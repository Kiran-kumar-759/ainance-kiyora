import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowRight,
  ArrowRightLeft,
  ArrowUpRight,
  BarChart3,
  BellRing,
  Bot,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  FileText,
  Info,
  Landmark,
  PiggyBank,
  Plus,
  RefreshCw,
  Sparkles,
  Target,
  TrendingDown,
  TrendingUp,
  Upload,
  Wallet,
} from 'lucide-react';
import { analyticsApi } from '../../services/analyticsApi';
import { billsApi } from '../../services/billsApi';
import { financeApi } from '../../services/financeApi';
import { loansApi, subscriptionsApi } from '../../services/phase6Api';
import { FinancialDashboard } from '../../types/finance';
import { AnalyticsDashboard, TransactionNavigationFilters } from '../../types/analytics';
import { formatDate, formatINR } from '../../lib/formatters';
import { loadSavingsGoals } from '../../lib/workspaceStore';
import {
  CategoryDonutChart,
  IncomeVsExpenseBarChart,
  TrendLineChart,
} from '../../components/charts/FinanceCharts';
import { ComparisonBadge, PeriodFilterBar } from '../../components/analytics/PeriodFilterBar';

interface DashboardPageProps {
  onNavigate: (view: string, txFilters?: TransactionNavigationFilters) => void;
  userName?: string | null;
}

function adaptLegacyDashboard(legacy: FinancialDashboard): AnalyticsDashboard {
  const zeroComp = {
    current_value: '0.00',
    previous_value: '0.00',
    absolute_difference: '0.00',
    percentage_change: null,
    trend_direction: 'flat' as const,
    is_zero_baseline: true,
    comparison_note: null,
  };
  return {
    total_assets: legacy.total_assets,
    total_liabilities: legacy.total_liabilities,
    net_financial_position: legacy.net_financial_position,
    account_count: legacy.account_count,
    balance_as_of_note:
      'Account balances and net financial position reflect real-time ledger balances.',
    period_bounds: {
      period: legacy.period,
      label: legacy.period.replace(/_/g, ' '),
      start_date: legacy.period_start,
      end_date: legacy.period_end,
      timezone: 'Asia/Kolkata',
      is_partial_period: false,
      days_in_period: 30,
      elapsed_days: 30,
    },
    total_income: legacy.total_income,
    total_expenses: legacy.total_expenses,
    net_savings: legacy.net_savings,
    savings_rate_pct: legacy.savings_rate_pct,
    income_comparison: zeroComp,
    expense_comparison: zeroComp,
    savings_comparison: zeroComp,
    income_vs_expense_series: [],
    spending_by_category: [],
    monthly_spending_trend: [],
    account_balances: legacy.accounts.map((a) => ({
      account_id: a.id,
      name: a.name,
      institution_name: a.institution_name,
      account_type: a.account_type,
      current_balance: a.current_balance,
      is_liability: a.account_type === 'credit_card' || a.account_type === 'loan_liability',
      currency: a.currency,
      source: a.source,
      status: a.status,
      transaction_count: 0,
      period_income: '0.00',
      period_expenses: '0.00',
      net_transaction_activity: '0.00',
    })),
    accounts: legacy.accounts,
    recent_transactions: legacy.recent_transactions,
    is_empty_state: legacy.account_count === 0 && legacy.recent_transactions.length === 0,
    traceability: {
      formula: 'Net Position = Assets - Liabilities',
      included_transaction_count: legacy.recent_transactions.length,
      excluded_transfer_count: 0,
      excluded_reversed_count: 0,
      currency: 'INR',
    },
  };
}

function AnimatedINR({
  value,
  isLoading,
  isInteger = false,
}: {
  value: string | number | null | undefined;
  isLoading?: boolean;
  isInteger?: boolean;
}) {
  const numeric = Number(value ?? 0);
  const safeTarget = Number.isFinite(numeric) ? numeric : 0;
  const isTestEnv = import.meta.env.MODE === 'test';
  const [display, setDisplay] = useState<number>(() => (isTestEnv ? safeTarget : 0));

  useEffect(() => {
    if (isTestEnv || isLoading) {
      setDisplay(isTestEnv ? safeTarget : 0);
      return;
    }
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      setDisplay(safeTarget);
      return;
    }
    let rafId = 0;
    const t0 = performance.now();
    const duration = 680;
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setDisplay(safeTarget * eased);
      if (p < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        setDisplay(safeTarget);
      }
    };
    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [safeTarget, isLoading, isTestEnv]);

  if (isInteger) {
    return <span className={isLoading ? 'opacity-50' : undefined}>{Math.round(display)}</span>;
  }
  return <span className={isLoading ? 'opacity-50' : undefined}>{formatINR(display)}</span>;
}

function MiniSparkline({ values, color }: { values: number[]; color: string }) {
  const pts = values.length >= 2 ? values : [40, 52, 48, 65, 60, 78];
  const w = 180;
  const h = 38;
  const mn = Math.min(...pts);
  const mx = Math.max(...pts) === mn ? mn + 1 : Math.max(...pts);
  const coords = pts.map((v, i) => [
    (i / (pts.length - 1)) * w,
    h - 4 - ((v - mn) / (mx - mn)) * (h - 10),
  ]);
  let path = `M${coords[0][0]},${coords[0][1]}`;
  for (let i = 1; i < coords.length; i += 1) {
    const cx = (coords[i - 1][0] + coords[i][0]) / 2;
    path += ` C${cx},${coords[i - 1][1]} ${cx},${coords[i][1]} ${coords[i][0]},${coords[i][1]}`;
  }
  const gradId = `sp-${color.replace('#', '')}`;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-10 mt-2 overflow-visible" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.35" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${path} L${w},${h} L0,${h}Z`} fill={`url(#${gradId})`} />
      <path d={path} fill="none" stroke={color} strokeWidth="1.8" />
    </svg>
  );
}

export const DashboardPage: React.FC<DashboardPageProps> = ({ onNavigate, userName }) => {
  const [period, setPeriod] = useState<string>('this_month');
  const [customStart, setCustomStart] = useState<string>('');
  const [customEnd, setCustomEnd] = useState<string>('');
  const [dateError, setDateError] = useState<string | null>(null);
  const [data, setData] = useState<AnalyticsDashboard | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [commitments, setCommitments] = useState<{
    billsDue: number;
    subsDue: number;
    emiCommitment: string | number;
    unreadAlerts: number;
  } | null>(null);

  const [goals, setGoals] = useState(() => loadSavingsGoals());

  useEffect(() => {
    const syncGoals = () => setGoals(loadSavingsGoals());
    window.addEventListener('fs:workspace-user-changed', syncGoals);
    return () => window.removeEventListener('fs:workspace-user-changed', syncGoals);
  }, []);

  useEffect(() => {
    let mounted = true;
    const loadCommitments = async () => {
      try {
        const [billsRes, subsRes, loansRes, notifRes] = await Promise.allSettled([
          billsApi.getOverview(),
          subscriptionsApi.getOverview(),
          loansApi.getOverview(),
          billsApi.getUnreadCount(),
        ]);
        if (!mounted) return;
        const billsDue =
          billsRes.status === 'fulfilled'
            ? (billsRes.value.upcoming_count ?? 0) + (billsRes.value.overdue_count ?? 0)
            : 0;
        const subsDue =
          subsRes.status === 'fulfilled' ? subsRes.value.renewals_due_soon_count ?? 0 : 0;
        const emiCommitment =
          loansRes.status === 'fulfilled' ? loansRes.value.total_monthly_emi_commitment ?? 0 : 0;
        const unreadAlerts =
          notifRes.status === 'fulfilled' ? notifRes.value.unread_count ?? 0 : 0;
        if (
          billsRes.status === 'fulfilled' ||
          subsRes.status === 'fulfilled' ||
          loansRes.status === 'fulfilled'
        ) {
          setCommitments({ billsDue, subsDue, emiCommitment, unreadAlerts });
        }
      } catch {
        // Non-blocking secondary summary
      }
    };
    void loadCommitments();
    return () => {
      mounted = false;
    };
  }, []);

  const fetchDashboard = async (
    selectedPeriod: string,
    startOverride?: string,
    endOverride?: string
  ) => {
    if (selectedPeriod === 'custom') {
      const s = startOverride ?? customStart;
      const e = endOverride ?? customEnd;
      if (!s || !e) return;
      if (s > e) {
        setDateError('Start date cannot be after end date.');
        return;
      }
      setDateError(null);
    }

    setIsLoading(true);
    setError(null);
    try {
      const res = await analyticsApi.getDashboard({
        period: selectedPeriod,
        start_date: selectedPeriod === 'custom' ? startOverride ?? customStart : undefined,
        end_date: selectedPeriod === 'custom' ? endOverride ?? customEnd : undefined,
      });
      setData(res);
    } catch (analyticsErr: unknown) {
      try {
        if (selectedPeriod !== 'custom') {
          const legacy = await financeApi.getDashboard(selectedPeriod);
          if (legacy && typeof legacy === 'object' && 'total_assets' in legacy) {
            setData(adaptLegacyDashboard(legacy));
            return;
          }
        }
      } catch {
        // Fall through
      }
      const msg =
        analyticsErr instanceof Error
          ? analyticsErr.message
          : 'Failed to load financial dashboard.';
      setError(msg);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (period !== 'custom') {
      void fetchDashboard(period);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period]);

  useEffect(() => {
    const onLedgerUpdated = () => {
      void fetchDashboard(period);
    };
    window.addEventListener('fs:ledger-updated', onLedgerUpdated);
    return () => window.removeEventListener('fs:ledger-updated', onLedgerUpdated);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, customStart, customEnd]);

  const handleCategoryDrilldown = (categoryId: string | null) => {
    onNavigate('transactions', {
      categoryId: categoryId || undefined,
      transactionType: 'expense',
      startDate: data?.period_bounds.start_date,
      endDate: data?.period_bounds.end_date,
    });
  };

  const trendIncomePts = useMemo(
    () => (data?.income_vs_expense_series || []).slice(-6).map((p) => Number(p.income) || 0),
    [data]
  );
  const trendExpensePts = useMemo(
    () => (data?.income_vs_expense_series || []).slice(-6).map((p) => Number(p.expenses) || 0),
    [data]
  );

  return (
    <div className="space-y-5">
      {/* Claude Dashboard Top Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-medium tracking-[-0.03em] text-[#F5F7F5]">
            Financial Overview
          </h1>
          <p className="text-xs sm:text-sm text-[#A0AAA4] mt-0.5">
            {userName ? `Welcome, ${userName} • ` : ''}
            Real-time balance positions, period cash flow, spending breakdown, and ledger analytics.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <PeriodFilterBar
            period={period}
            startDate={customStart}
            endDate={customEnd}
            onPeriodChange={(p) => {
              setDateError(null);
              setPeriod(p);
            }}
            onStartDateChange={setCustomStart}
            onEndDateChange={setCustomEnd}
            onApplyCustom={() => fetchDashboard('custom')}
            dateError={dateError}
          />

          <button
            type="button"
            onClick={() => fetchDashboard(period)}
            disabled={isLoading}
            className="h-[38px] w-[38px] rounded-[10px] border border-white/[0.08] bg-[#111916] hover:border-[#8BEE42]/30 grid place-items-center text-[#A0AAA4] hover:text-[#F5F7F5] transition-colors"
            title="Refresh Data"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={() => onNavigate('transactions')}
            className="fs-btn-lime h-[38px] px-4 inline-flex items-center gap-1.5 text-xs sm:text-sm"
          >
            <Plus className="w-4 h-4" />
            <span>Add Transaction</span>
          </button>
        </div>
      </div>

      {/* Error State */}
      {error && (
        <div className="p-4 bg-[#FF7A7A]/10 border border-[#FF7A7A]/35 rounded-xl text-[#ffb4b4] flex items-center space-x-3 text-sm">
          <AlertCircle className="w-5 h-5 flex-shrink-0 text-[#FF7A7A]" />
          <div className="flex-1">
            <span className="font-semibold">Error:</span> {error}
          </div>
          <button
            type="button"
            onClick={() => fetchDashboard(period)}
            className="underline text-[#F5F7F5] hover:text-[#8BEE42] font-medium"
          >
            Retry
          </button>
        </div>
      )}

      {/* Clarity Banner: Real-time Balances vs Selected Transaction Period */}
      {data && (
        <div className="px-4 py-2.5 bg-white/[0.03] border border-dashed border-white/[0.14] rounded-xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-[#A0AAA4]">
          <div className="flex items-center space-x-2">
            <Info className="w-4 h-4 text-[#5B9CFF] flex-shrink-0" />
            <span>
              <strong className="text-[#F5F7F5]">Balances vs. Period:</strong> Net Financial Position, Assets, and Credit Card
              Debt show <strong className="text-[#F5F7F5]">current real-time account balances</strong>, whereas Income,
              Expenses, and Charts reflect{' '}
              <strong className="text-[#F5F7F5]">
                {formatDate(data.period_bounds.start_date)} – {formatDate(data.period_bounds.end_date)}
              </strong>{' '}
              (IST).
            </span>
          </div>
          <div className="flex items-center space-x-3 whitespace-nowrap">
            <button
              type="button"
              onClick={() => onNavigate('analytics')}
              className="text-[#8BEE42] hover:underline font-medium inline-flex items-center space-x-1"
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>Full Analytics &rarr;</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="text-[#5B9CFF] hover:underline font-medium inline-flex items-center space-x-1"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Reports &amp; CSV &rarr;</span>
            </button>
          </div>
        </div>
      )}

      {/* Getting Started Checklist for Empty Workspaces */}
      {data && !isLoading && data.account_count === 0 && (
        <div className="rounded-2xl glass-accent p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#8BEE42]">
                <Sparkles className="w-3.5 h-3.5" />
                Getting Started Checklist
              </span>
              <h2 className="text-base font-medium text-[#F5F7F5] mt-0.5">
                Populate your workspace with your real financial records
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('assistant')}
              className="fs-btn-lime inline-flex items-center gap-1.5 px-3 py-1.5 text-xs self-start"
            >
              <Bot className="w-3.5 h-3.5" />
              <span>Ask AI Copilot</span>
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              {
                title: '1. Connect Bank Account',
                desc: 'Search Indian banks or link simulated bank feeds',
                view: 'banking',
                icon: Landmark,
              },
              {
                title: '2. Add Account Manually',
                desc: 'Set opening balance & separate credit cards',
                view: 'accounts',
                icon: Wallet,
              },
              {
                title: '3. Upload Statement',
                desc: 'Import HDFC/ICICI/SBI CSV or XLSX',
                view: 'imports',
                icon: Upload,
              },
              {
                title: '4. Track Bills, OTT & EMIs',
                desc: 'Configure bills, subscriptions & reminders',
                view: 'bills',
                icon: CalendarClock,
              },
            ].map((step) => {
              const StepIcon = step.icon;
              return (
                <button
                  key={step.title}
                  type="button"
                  onClick={() => onNavigate(step.view)}
                  className="text-left rounded-xl bg-[#0D1210] border border-white/[0.08] p-3.5 hover:border-[#8BEE42]/30 transition-all"
                >
                  <div className="flex items-center justify-between text-[#8BEE42]">
                    <StepIcon className="w-4 h-4" />
                    <ArrowRight className="w-3.5 h-3.5" />
                  </div>
                  <p className="text-xs font-semibold text-[#F5F7F5] mt-2">{step.title}</p>
                  <p className="text-[11px] text-[#68736C] mt-0.5">{step.desc}</p>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Claude 4 Hero KPI Cards (clean ambient glass + smooth cubic count-up) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="fs-gl p-4 sm:p-5 flex flex-col justify-between min-h-[156px]">
          <div className="flex items-center justify-between text-[13px] text-[#F5F7F5]/90">
            <span>Net Financial Position</span>
            <span className="p-1.5 rounded-lg bg-white/10 text-[#8BEE42]">
              <PiggyBank className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-2">
            <div className="text-2xl font-medium tracking-[-0.03em] text-[#F5F7F5] tabular-nums">
              <AnimatedINR value={data?.net_financial_position} isLoading={isLoading && !data} />
            </div>
            <p className="text-[11.5px] text-[#F5F7F5]/70 mt-0.5">Total Assets minus Credit Card Debt</p>
          </div>
          <MiniSparkline values={[42, 48, 45, 58, 63, 74]} color="#8BEE42" />
        </div>

        <div className="fs-panel p-4 sm:p-5 flex flex-col justify-between min-h-[156px]">
          <div className="flex items-center justify-between text-[13px] text-[#A0AAA4]">
            <span>Total Assets</span>
            <span className="p-1.5 rounded-lg bg-[#36D98A]/10 text-[#36D98A]">
              <Wallet className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-2">
            <div className="text-2xl font-medium tracking-[-0.03em] text-[#36D98A] tabular-nums">
              <AnimatedINR value={data?.total_assets} isLoading={isLoading && !data} />
            </div>
            <p className="text-[11.5px] text-[#68736C] mt-0.5">Savings, Current, Cash &amp; Wallets</p>
          </div>
          <MiniSparkline
            values={trendIncomePts.length >= 2 ? trendIncomePts : [35, 42, 40, 50, 56, 62]}
            color="#36D98A"
          />
        </div>

        <div className="fs-panel p-4 sm:p-5 flex flex-col justify-between min-h-[156px]">
          <div className="flex items-center justify-between text-[13px] text-[#A0AAA4]">
            <span>Credit Card Outstanding</span>
            <span className="p-1.5 rounded-lg bg-[#FF7A7A]/10 text-[#FF7A7A]">
              <CreditCard className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-2">
            <div className="text-2xl font-medium tracking-[-0.03em] text-[#FF7A7A] tabular-nums">
              <AnimatedINR value={data?.total_liabilities} isLoading={isLoading && !data} />
            </div>
            <p className="text-[11.5px] text-[#68736C] mt-0.5">Total outstanding card liability</p>
          </div>
          <MiniSparkline
            values={trendExpensePts.length >= 2 ? trendExpensePts : [28, 32, 24, 30, 22, 18]}
            color="#A78BFA"
          />
        </div>

        <div className="fs-panel p-4 sm:p-5 flex flex-col justify-between min-h-[156px]">
          <div className="flex items-center justify-between text-[13px] text-[#A0AAA4]">
            <span>Active Accounts</span>
            <span className="p-1.5 rounded-lg bg-[#5B9CFF]/10 text-[#5B9CFF]">
              <Landmark className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-2">
            <div className="text-2xl font-medium tracking-[-0.03em] text-[#F5F7F5] tabular-nums">
              <AnimatedINR value={data?.account_count ?? 0} isLoading={isLoading && !data} isInteger />
            </div>
            <button
              type="button"
              onClick={() => onNavigate('accounts')}
              className="text-xs text-[#8BEE42] hover:underline font-medium mt-0.5"
            >
              Manage Accounts &rarr;
            </button>
          </div>
          <MiniSparkline values={[20, 30, 30, 45, 45, 60]} color="#5B9CFF" />
        </div>
      </div>

      {/* Period Cash Flow Strip + Period-over-Period Comparisons */}
      <div className="fs-panel p-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between pb-4 border-b border-white/[0.08] gap-2">
          <div>
            <h2 className="text-[15px] font-medium text-[#F5F7F5]">
              Period Cash Flow ({data?.period_bounds.label || 'Current Period'})
            </h2>
            <p className="text-xs text-[#68736C]">
              {data?.period_bounds.start_date ? formatDate(data.period_bounds.start_date) : ''} to{' '}
              {data?.period_bounds.end_date ? formatDate(data.period_bounds.end_date) : ''} •
              Excludes internal transfers &amp; reversals
            </p>
          </div>
          <div className="inline-flex items-center space-x-1.5 px-3 py-1 bg-[#8BEE42]/10 border border-[#8BEE42]/25 text-[#8BEE42] rounded-full text-xs font-medium">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>
              Savings Rate:{' '}
              {data?.savings_rate_pct !== null && data?.savings_rate_pct !== undefined
                ? `${data.savings_rate_pct}%`
                : 'N/A (Zero Income)'}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-4">
          <div className="flex items-start space-x-4">
            <div className="w-11 h-11 rounded-xl bg-[#36D98A]/10 text-[#36D98A] flex items-center justify-center flex-shrink-0">
              <TrendingUp className="w-5 h-5" />
            </div>
            <div>
              <span className="text-xs text-[#A0AAA4] font-medium">Total Income</span>
              <div className="text-xl font-medium text-[#36D98A] mt-0.5 tabular-nums">
                <AnimatedINR value={data?.total_income} isLoading={isLoading && !data} />
              </div>
              <div className="mt-1">
                <ComparisonBadge comparison={data?.income_comparison} />
              </div>
            </div>
          </div>

          <div className="flex items-start space-x-4">
            <div className="w-11 h-11 rounded-xl bg-[#A78BFA]/15 text-[#A78BFA] flex items-center justify-center flex-shrink-0">
              <TrendingDown className="w-5 h-5" />
            </div>
            <div>
              <span className="text-xs text-[#A0AAA4] font-medium">Total Expenses</span>
              <div className="text-xl font-medium text-[#F5F7F5] mt-0.5 tabular-nums">
                <AnimatedINR value={data?.total_expenses} isLoading={isLoading && !data} />
              </div>
              <div className="mt-1">
                <ComparisonBadge comparison={data?.expense_comparison} invertGood />
              </div>
            </div>
          </div>

          <div className="flex items-start space-x-4">
            <div className="w-11 h-11 rounded-xl bg-[#5B9CFF]/15 text-[#5B9CFF] flex items-center justify-center flex-shrink-0">
              <ArrowRightLeft className="w-5 h-5" />
            </div>
            <div>
              <span className="text-xs text-[#A0AAA4] font-medium">Net Savings</span>
              <div className="text-xl font-medium text-[#5B9CFF] mt-0.5 tabular-nums">
                <AnimatedINR value={data?.net_savings} isLoading={isLoading && !data} />
              </div>
              <div className="mt-1">
                <ComparisonBadge comparison={data?.savings_comparison} />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Upcoming Commitments + Quick Actions Strip */}
      <div className="fs-panel p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        {commitments ? (
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <div className="flex items-center gap-2">
              <span className="p-2 rounded-lg bg-[#8BEE42]/10 text-[#8BEE42]">
                <CalendarClock className="w-4 h-4" />
              </span>
              <div>
                <p className="text-[#68736C]">Bills Due / Overdue</p>
                <p className="font-semibold text-[#F5F7F5]">{commitments.billsDue} pending</p>
              </div>
            </div>
            <div className="h-7 w-px bg-white/[0.08] hidden sm:block" />
            <div>
              <p className="text-[#68736C]">OTT Renewals Soon</p>
              <p className="font-semibold text-[#F5F7F5]">{commitments.subsDue} upcoming</p>
            </div>
            <div className="h-7 w-px bg-white/[0.08] hidden sm:block" />
            <div>
              <p className="text-[#68736C]">Monthly EMI Commitment</p>
              <p className="font-semibold text-[#F5F7F5] tabular-nums">
                {formatINR(commitments.emiCommitment)}
              </p>
            </div>
          </div>
        ) : (
          <div className="text-xs text-[#68736C]">Quick workspace shortcuts</div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('transfers')}
            className="h-[34px] px-3 rounded-[10px] border border-white/[0.08] bg-[#17211B] hover:border-[#8BEE42]/30 text-xs font-medium text-[#F5F7F5] inline-flex items-center gap-1.5"
          >
            <ArrowRightLeft className="w-3.5 h-3.5 text-[#5B9CFF]" />
            <span>Transfer Money</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('accounts')}
            className="h-[34px] px-3 rounded-[10px] border border-white/[0.08] bg-[#17211B] hover:border-[#8BEE42]/30 text-xs font-medium text-[#F5F7F5] inline-flex items-center gap-1.5"
          >
            <Wallet className="w-3.5 h-3.5 text-[#36D98A]" />
            <span>Add Account</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('imports')}
            className="h-[34px] px-3 rounded-[10px] border border-white/[0.08] bg-[#17211B] hover:border-[#8BEE42]/30 text-xs font-medium text-[#F5F7F5] inline-flex items-center gap-1.5"
          >
            <Landmark className="w-3.5 h-3.5 text-[#A78BFA]" />
            <span>Import Statement</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('budgets')}
            className="h-[34px] px-3 rounded-[10px] border border-white/[0.08] bg-[#17211B] hover:border-[#8BEE42]/30 text-xs font-medium text-[#F5F7F5]"
          >
            Budgets
          </button>
          <button
            type="button"
            onClick={() => onNavigate('reminders')}
            className="h-[34px] px-3 rounded-[10px] bg-[#8BEE42]/10 border border-[#8BEE42]/25 text-[#8BEE42] text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <BellRing className="w-3.5 h-3.5" />
            <span>Reminders{commitments && commitments.unreadAlerts > 0 ? ` (${commitments.unreadAlerts})` : ''}</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('forecasting')}
            className="h-[34px] px-3 rounded-[10px] border border-white/[0.08] bg-[#111916] hover:border-[#8BEE42]/30 text-[#A0AAA4] hover:text-[#F5F7F5] text-xs font-medium"
          >
            Forecast &rarr;
          </button>
        </div>
      </div>

      {/* Main Claude Asymmetric Grid: Left Charts/Ledger + Right Donut/Accounts/Goals */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_350px] gap-4 items-start">
        <div className="space-y-4 min-w-0">
          {/* Income vs Expenses Chart */}
          <section className="fs-panel p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-[15px] font-medium text-[#F5F7F5]">Income vs Expenses</h2>
              <button
                type="button"
                onClick={() => onNavigate('analytics')}
                className="text-xs text-[#8BEE42] hover:underline font-medium"
              >
                Inspect Cash Flow &rarr;
              </button>
            </div>
            <IncomeVsExpenseBarChart
              series={data?.income_vs_expense_series || []}
              periodLabel={data?.period_bounds.label}
            />
          </section>

          {/* 6-Month Spending Trend */}
          <section className="fs-panel p-5">
            <div className="flex items-center justify-between mb-2">
              <div>
                <h2 className="text-[15px] font-medium text-[#F5F7F5]">6-Month Spending Trend</h2>
                <p className="text-xs text-[#68736C]">Monthly expense progression from actual ledger entries</p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('analytics')}
                className="text-xs text-[#8BEE42] hover:underline font-medium"
              >
                Historical Trends &amp; Comparisons &rarr;
              </button>
            </div>
            <TrendLineChart
              series={data?.monthly_spending_trend || []}
              metric="expenses"
              color="#A78BFA"
              label="Monthly Expenses (INR)"
            />
          </section>

          {/* Recent Transactions & Upcoming Payments Row */}
          <div className="grid grid-cols-1 lg:grid-cols-[1.25fr_1fr] gap-4">
            <section id="sec-tx" className="fs-panel p-5">
              <div className="flex items-center justify-between pb-3 border-b border-white/[0.08]">
                <h2 className="text-[15px] font-medium text-[#F5F7F5]">Recent Transactions</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('transactions')}
                  className="text-xs px-2.5 py-1 rounded-md bg-white/[0.06] text-[#A0AAA4] hover:text-[#F5F7F5]"
                >
                  View all
                </button>
              </div>

              <div className="mt-4 overflow-x-auto">
                {data?.recent_transactions.length === 0 ? (
                  <div className="text-center py-8 text-[#68736C] text-xs">
                    <p>No transactions recorded for this period.</p>
                    <div className="mt-3 flex flex-wrap justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => onNavigate('transactions')}
                        className="fs-btn-lime px-3 py-1.5 text-xs"
                      >
                        + Record Transaction
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigate('imports')}
                        className="px-3 py-1.5 bg-[#17211B] border border-white/[0.08] text-[#F5F7F5] rounded-lg text-xs"
                      >
                        Upload Bank Statement
                      </button>
                    </div>
                  </div>
                ) : (
                  <table className="w-full text-left text-[13px]">
                    <thead>
                      <tr className="text-xs text-[#68736C] border-b border-white/[0.08]">
                        <th className="pb-2 font-normal">Description</th>
                        <th className="pb-2 font-normal">Account</th>
                        <th className="pb-2 text-right font-normal">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.08]">
                      {data?.recent_transactions.slice(0, 7).map((tx) => (
                        <tr key={tx.id} className="hover:bg-white/[0.03] transition-colors">
                          <td className="py-2.5">
                            <div className="font-medium text-[#F5F7F5] leading-snug">{tx.description}</div>
                            <div className="text-[11px] text-[#68736C] flex items-center gap-1.5 mt-0.5">
                              <span>{formatDate(tx.transaction_date)}</span>
                              {tx.category_name && (
                                <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[#A0AAA4]">
                                  {tx.category_name}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 text-xs text-[#A0AAA4]">{tx.account_name || 'Account'}</td>
                          <td className="py-2.5 text-right font-medium tabular-nums whitespace-nowrap">
                            {tx.transaction_type === 'income' ? (
                              <span className="text-[#36D98A] inline-flex items-center">
                                <ArrowDownLeft className="w-3.5 h-3.5 mr-0.5" />+{formatINR(tx.amount)}
                              </span>
                            ) : tx.transaction_type === 'expense' ? (
                              <span className="text-[#F5F7F5] inline-flex items-center">
                                <ArrowUpRight className="w-3.5 h-3.5 mr-0.5 text-[#FF7A7A]" />-{formatINR(tx.amount)}
                              </span>
                            ) : (
                              <span className="text-[#5B9CFF] inline-flex items-center">
                                <ArrowRightLeft className="w-3.5 h-3.5 mr-0.5" />{formatINR(tx.amount)}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </section>

            {/* Upcoming Payments Summary */}
            <section id="sec-up" className="fs-panel p-5">
              <div className="flex items-center justify-between pb-3 border-b border-white/[0.08]">
                <h2 className="text-[15px] font-medium text-[#F5F7F5]">Upcoming Payments</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('bills')}
                  className="text-xs text-[#8BEE42] hover:underline font-medium"
                >
                  Open Bills &rarr;
                </button>
              </div>
              <div className="divide-y divide-white/[0.08] mt-2 text-xs">
                <div className="py-3 flex items-center justify-between">
                  <div>
                    <p className="font-medium text-[#F5F7F5]">Scheduled Bills</p>
                    <p className="text-[#68736C]">Upcoming &amp; overdue utility bills</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('bills')}
                    className="fs-tag hover:border-[#8BEE42]/30"
                  >
                    {commitments ? `${commitments.billsDue} pending` : 'Manage'}
                  </button>
                </div>
                <div className="py-3 flex items-center justify-between">
                  <div>
                    <p className="font-medium text-[#F5F7F5]">Subscriptions &amp; OTT</p>
                    <p className="text-[#68736C]">Active recurring renewals</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('subscriptions')}
                    className="fs-tag hover:border-[#8BEE42]/30"
                  >
                    {commitments ? `${commitments.subsDue} due soon` : 'View'}
                  </button>
                </div>
                <div className="py-3 flex items-center justify-between">
                  <div>
                    <p className="font-medium text-[#F5F7F5]">Loan EMIs</p>
                    <p className="text-[#68736C]">Monthly EMI commitments</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('loans')}
                    className="fs-tag tabular-nums hover:border-[#8BEE42]/30"
                  >
                    {commitments ? formatINR(commitments.emiCommitment) : 'Track'}
                  </button>
                </div>
              </div>
            </section>
          </div>
        </div>

        {/* Right Sticky Summary Stack: Expense Donut + Accounts + Savings Goals */}
        <aside className="space-y-4 min-w-0">
          <section id="sec-exp" className="fs-panel p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-[15px] font-medium text-[#F5F7F5]">Spending by Category</h2>
              <span className="text-[11px] text-[#68736C]">Click to filter</span>
            </div>
            <CategoryDonutChart
              items={data?.spending_by_category || []}
              totalAmount={data?.total_expenses ?? '0.00'}
              onSelectCategory={(catId) => handleCategoryDrilldown(catId)}
            />
          </section>

          <section className="fs-panel p-5">
            <div className="flex items-center justify-between pb-3 border-b border-white/[0.08]">
              <h2 className="text-[15px] font-medium text-[#F5F7F5]">Account Balances</h2>
              <button
                type="button"
                onClick={() => onNavigate('accounts')}
                className="text-xs text-[#8BEE42] hover:underline font-medium"
              >
                View All ({data?.accounts.length ?? 0})
              </button>
            </div>
            <div className="space-y-2.5 mt-3">
              {data?.accounts.length === 0 ? (
                <div className="text-center py-4 text-xs text-[#68736C]">
                  <p>No financial accounts yet.</p>
                  <button
                    type="button"
                    onClick={() => onNavigate('accounts')}
                    className="mt-2 text-[#8BEE42] hover:underline font-medium"
                  >
                    + Create Your First Account
                  </button>
                </div>
              ) : (
                data?.accounts.slice(0, 5).map((acc) => (
                  <button
                    key={acc.id}
                    type="button"
                    onClick={() => onNavigate('transactions', { accountId: acc.id })}
                    className="w-full flex items-center justify-between p-2.5 rounded-xl border border-white/[0.08] bg-[#0D1210] hover:border-[#8BEE42]/30 transition-colors text-left"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[#F5F7F5] truncate">{acc.name}</div>
                      <div className="text-[11px] text-[#68736C] capitalize">
                        {acc.account_type.replace('_', ' ')}
                      </div>
                    </div>
                    <div
                      className={`text-xs font-semibold tabular-nums ${
                        acc.account_type === 'credit_card' || acc.account_type === 'loan_liability'
                          ? 'text-[#FF7A7A]'
                          : 'text-[#36D98A]'
                      }`}
                    >
                      {formatINR(acc.current_balance)}
                    </div>
                  </button>
                ))
              )}
            </div>
          </section>

          <section id="sec-goals" className="fs-panel p-5">
            <div className="flex items-center justify-between pb-3 border-b border-white/[0.08]">
              <h2 className="text-[15px] font-medium text-[#F5F7F5] flex items-center gap-2">
                <Target className="w-4 h-4 text-[#8BEE42]" />
                <span>Savings Goals</span>
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('goals')}
                className="text-xs text-[#8BEE42] hover:underline font-medium"
              >
                Manage &rarr;
              </button>
            </div>
            <div className="divide-y divide-white/[0.08] mt-1">
              {goals.slice(0, 3).map((g) => {
                const pct = Math.min(100, Math.round((g.saved / Math.max(1, g.target)) * 100));
                return (
                  <div key={g.id} className="py-3">
                    <div className="flex justify-between text-xs text-[#F5F7F5]">
                      <span>{g.name}</span>
                      <span className="tabular-nums font-medium">{pct}%</span>
                    </div>
                    <div className="fs-bar my-2">
                      <i style={{ width: `${pct}%`, background: g.color }} />
                    </div>
                    <small className="text-[11px] text-[#68736C] tabular-nums">
                      {formatINR(g.saved)} of {formatINR(g.target)} • {formatINR(Math.max(0, g.target - g.saved))} to go
                    </small>
                  </div>
                );
              })}
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
};
