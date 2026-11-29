import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowUpRight, Edit3, PieChart, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { formatINR } from '../../lib/formatters';
import { BudgetLimitItem, loadBudgets, saveBudgets } from '../../lib/workspaceStore';
import { analyticsApi } from '../../services/analyticsApi';
import { financeApi } from '../../services/financeApi';
import { CategoryBreakdownItem, TransactionNavigationFilters } from '../../types/analytics';
import { Badge } from '../../components/common/Badge';
import { Button, ConfirmDialog, Modal, PageHeader } from '../../components/ui/Primitives';
import { useToast } from '../../components/ui/ToastProvider';

interface BudgetsPageProps {
  onNavigate?: (view: string, txFilters?: TransactionNavigationFilters) => void;
}

const DEFAULT_CATEGORIES = [
  'Food & Dining',
  'Groceries',
  'Transport',
  'Shopping',
  'Utilities',
  'Entertainment',
  'Health & Medical',
  'Other',
];

export const BudgetsPage: React.FC<BudgetsPageProps> = ({ onNavigate }) => {
  const { pushToast } = useToast();
  const [budgets, setBudgets] = useState<BudgetLimitItem[]>(() => loadBudgets());
  const [spendingByCategory, setSpendingByCategory] = useState<CategoryBreakdownItem[]>([]);
  const [availableCategories, setAvailableCategories] = useState<string[]>(DEFAULT_CATEGORIES);

  const [budgetModal, setBudgetModal] = useState(false);
  const [editingItem, setEditingItem] = useState<BudgetLimitItem | null>(null);
  const [category, setCategory] = useState(DEFAULT_CATEGORIES[0]);
  const [limitInput, setLimitInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [confirmDeleteItem, setConfirmDeleteItem] = useState<BudgetLimitItem | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadLiveSpend = async () => {
    setRefreshing(true);
    try {
      const [dashRes, catRes] = await Promise.allSettled([
        analyticsApi.getDashboard({ period: 'this_month' }),
        financeApi.listCategories('expense'),
      ]);
      if (dashRes.status === 'fulfilled' && Array.isArray(dashRes.value.spending_by_category)) {
        setSpendingByCategory(dashRes.value.spending_by_category);
      }
      if (catRes.status === 'fulfilled' && Array.isArray(catRes.value) && catRes.value.length > 0) {
        const names = Array.from(new Set([...catRes.value.map((c) => c.name), ...DEFAULT_CATEGORIES]));
        setAvailableCategories(names);
      }
    } catch {
      // Non-fatal; fallback to zero spend when offline
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    void loadLiveSpend();
    const onRefresh = () => void loadLiveSpend();
    const onWorkspaceUserChanged = () => setBudgets(loadBudgets());
    window.addEventListener('fs:notifications-changed', onRefresh);
    window.addEventListener('fs:workspace-user-changed', onWorkspaceUserChanged);
    return () => {
      window.removeEventListener('fs:notifications-changed', onRefresh);
      window.removeEventListener('fs:workspace-user-changed', onWorkspaceUserChanged);
    };
  }, []);

  const spentLookup = useMemo(() => {
    const map: Record<string, { amount: number; categoryId?: string | null; count: number }> = {};
    for (const item of spendingByCategory) {
      map[item.category_name.toLowerCase()] = {
        amount: Number(item.total_amount) || 0,
        categoryId: item.category_id,
        count: item.transaction_count || 0,
      };
    }
    return map;
  }, [spendingByCategory]);

  const findCategoryMatch = (catName: string) => {
    const lower = catName.toLowerCase().trim();
    if (spentLookup[lower] !== undefined) return spentLookup[lower];
    const direct = Object.entries(spentLookup).find(
      ([key]) => key.includes(lower) || lower.includes(key)
    );
    if (direct) return direct[1];
    const tokens = lower.split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && t !== 'and');
    if (tokens.length > 0) {
      const byToken = Object.entries(spentLookup).find(([key]) =>
        tokens.some((tok) => key.includes(tok))
      );
      if (byToken) return byToken[1];
    }
    return { amount: 0, categoryId: undefined, count: 0 };
  };

  const getSpent = (catName: string): number => findCategoryMatch(catName).amount;

  const calendarStats = useMemo(() => {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const elapsedDays = Math.max(1, now.getDate());
    const daysRemaining = Math.max(1, daysInMonth - elapsedDays + 1);
    return { daysInMonth, elapsedDays, daysRemaining };
  }, []);

  const totals = useMemo(() => {
    let totalBudget = 0;
    let totalSpent = 0;
    let overCount = 0;
    for (const b of budgets) {
      const spent = getSpent(b.category);
      totalBudget += b.limit;
      totalSpent += spent;
      if (spent > b.limit) overCount += 1;
    }
    return {
      totalBudget,
      totalSpent,
      remaining: totalBudget - totalSpent,
      overCount,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [budgets, spentLookup]);

  const openCreate = () => {
    setEditingItem(null);
    setCategory(availableCategories[0] || DEFAULT_CATEGORIES[0]);
    setLimitInput('');
    setFormError(null);
    setBudgetModal(true);
  };

  const openEdit = (item: BudgetLimitItem) => {
    setEditingItem(item);
    setCategory(item.category);
    setLimitInput(String(item.limit));
    setFormError(null);
    setBudgetModal(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const numeric = parseFloat(limitInput.replace(/,/g, ''));
    if (!Number.isFinite(numeric) || numeric <= 0) {
      setFormError('Enter a monthly budget limit above ₹0.');
      return;
    }
    const duplicate = budgets.some(
      (b) => b.id !== editingItem?.id && b.category.toLowerCase() === category.toLowerCase()
    );
    if (duplicate) {
      setFormError(`A budget for ${category} already exists.`);
      return;
    }

    const updated = editingItem
      ? budgets.map((b) =>
          b.id === editingItem.id ? { ...b, category, limit: Math.round(numeric) } : b
        )
      : [...budgets, { id: `b-${Date.now()}`, category, limit: Math.round(numeric) }];

    setBudgets(updated);
    saveBudgets(updated);
    setBudgetModal(false);
  };

  const handleDelete = (item: BudgetLimitItem) => {
    setConfirmDeleteItem(item);
  };

  const confirmDeleteAction = () => {
    if (!confirmDeleteItem) return;
    const item = confirmDeleteItem;
    setConfirmDeleteItem(null);
    setDeletingId(item.id);
    window.setTimeout(() => {
      const updated = budgets.filter((b) => b.id !== item.id);
      setBudgets(updated);
      saveBudgets(updated);
      setDeletingId(null);
      pushToast({
        tone: 'info',
        title: `Deleted Budget: ${item.category}`,
        description: `Monthly limit (${formatINR(item.limit)}) removed.`,
      });
      window.dispatchEvent(new Event('fs:notifications-changed'));
    }, 220);
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Budgets"
        subtitle="Monthly spending limits per category compared against your recorded current-month expenses"
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              loading={refreshing}
              onClick={() => void loadLiveSpend()}
              icon={<RefreshCw className="w-3.5 h-3.5" />}
            >
              Sync Spend
            </Button>
            {onNavigate && (
              <Button variant="outline" size="sm" onClick={() => onNavigate('analytics')}>
                View Analytics &rarr;
              </Button>
            )}
            <Button variant="primary" size="sm" onClick={openCreate} icon={<Plus className="w-4 h-4" />}>
              Add Budget
            </Button>
          </div>
        }
      />

      {/* KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="fs-panel p-4 sm:p-5">
          <p className="text-xs text-[#A0AAA4]">Total Monthly Budget</p>
          <p className="mt-1.5 text-2xl font-medium tracking-tight text-[#F5F7F5] tabular-nums">
            {formatINR(totals.totalBudget)}
          </p>
        </div>
        <div className="fs-panel p-4 sm:p-5">
          <p className="text-xs text-[#A0AAA4]">Spent This Month</p>
          <p className="mt-1.5 text-2xl font-medium tracking-tight text-[#A78BFA] tabular-nums">
            {formatINR(totals.totalSpent)}
          </p>
        </div>
        <div className="fs-panel p-4 sm:p-5">
          <p className="text-xs text-[#A0AAA4]">Remaining Allowance</p>
          <p
            className={`mt-1.5 text-2xl font-medium tracking-tight tabular-nums ${
              totals.remaining < 0 ? 'text-[#FF7A7A]' : 'text-[#36D98A]'
            }`}
          >
            {formatINR(totals.remaining)}
          </p>
        </div>
      </div>

      {/* Budget Cards Grid */}
      {budgets.length === 0 ? (
        <div className="fs-panel p-10 text-center space-y-3">
          <PieChart className="w-8 h-8 mx-auto text-[#8BEE42]" />
          <p className="text-sm font-medium text-[#F5F7F5]">No category budgets configured yet</p>
          <p className="text-xs text-[#68736C]">Add a monthly budget target to monitor category spending automatically.</p>
          <Button variant="primary" size="sm" onClick={openCreate}>
            Add Budget
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {budgets.map((b) => {
            const match = findCategoryMatch(b.category);
            const spent = match.amount;
            const pct = b.limit > 0 ? Math.round((spent / b.limit) * 100) : 0;
            const remaining = b.limit - spent;
            const dailyAllowance = remaining > 0 ? Math.floor(remaining / calendarStats.daysRemaining) : 0;
            const projected = Math.round((spent / calendarStats.elapsedDays) * calendarStats.daysInMonth);
            const barColor = pct > 100 ? '#FF7A7A' : pct >= 80 ? '#f5c36b' : '#8BEE42';
            const badgeVariant = pct > 100 ? 'danger' : pct >= 80 ? 'warning' : 'success';

            return (
              <div
                key={b.id}
                className={`fs-panel relative p-5 flex flex-col gap-3 overflow-hidden transition-all duration-200 ${
                  deletingId === b.id ? 'opacity-0 scale-95 pointer-events-none' : 'opacity-100 scale-100'
                }`}
              >
                <div className="absolute left-4 right-4 top-0 h-[2px] rounded-full bg-gradient-to-r from-[#A78BFA] to-[#8BEE42] opacity-70" />
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-medium text-[#F5F7F5]">{b.category}</h3>
                    <p className="text-xs text-[#68736C]">
                      Monthly limit{match.count > 0 ? ` · ${match.count} txns` : ''}
                    </p>
                  </div>
                  <Badge variant={badgeVariant}>{pct}% used</Badge>
                </div>

                <div>
                  <div className="text-xl font-medium text-[#F5F7F5] tabular-nums">
                    {formatINR(spent)}{' '}
                    <span className="text-xs font-normal text-[#68736C]">of {formatINR(b.limit)}</span>
                  </div>
                  <div className="fs-bar mt-2.5">
                    <i style={{ width: `${Math.min(100, pct)}%`, background: barColor }} />
                  </div>
                </div>

                {spent > b.limit ? (
                  <div className="flex items-center gap-1.5 text-xs text-[#FF7A7A]">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>Over budget by {formatINR(spent - b.limit)}</span>
                  </div>
                ) : (
                  <div className="space-y-1 text-xs text-[#A0AAA4]">
                    <div className="flex items-center justify-between">
                      <span>Remaining</span>
                      <span className="font-medium text-[#F5F7F5] tabular-nums">
                        {formatINR(remaining)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-[#68736C]">
                      <span>Safe pace ({calendarStats.daysRemaining}d left)</span>
                      <span className="tabular-nums text-[#A0AAA4]">{formatINR(dailyAllowance)}/day</span>
                    </div>
                    {spent > 0 && (
                      <div className="flex items-center justify-between text-[11px] text-[#68736C]">
                        <span>Projected month-end</span>
                        <span
                          className={`tabular-nums ${
                            projected > b.limit ? 'text-[#f5c36b]' : 'text-[#36D98A]'
                          }`}
                        >
                          {formatINR(projected)}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                <div className="flex items-center gap-2 pt-2 border-t border-white/[0.08] mt-auto">
                  {onNavigate && match.categoryId && (
                    <button
                      type="button"
                      onClick={() =>
                        onNavigate('transactions', {
                          categoryId: match.categoryId || undefined,
                          transactionType: 'expense',
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#8BEE42]/10 border border-[#8BEE42]/25 text-xs text-[#8BEE42] hover:bg-[#8BEE42]/20"
                    >
                      <span>Txns</span>
                      <ArrowUpRight className="w-3 h-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openEdit(b)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-white/[0.08] text-xs text-[#A0AAA4] hover:text-[#F5F7F5] hover:border-[#8BEE42]/30"
                  >
                    <Edit3 className="w-3 h-3" />
                    <span>Edit</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(b)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-white/[0.08] text-xs text-[#A0AAA4] hover:text-[#FF7A7A] hover:border-[#FF7A7A]/40"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Delete</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {(() => {
        const unbudgeted = spendingByCategory.filter((item) => {
          const amt = Number(item.total_amount) || 0;
          if (amt <= 0) return false;
          const lower = item.category_name.toLowerCase();
          return !budgets.some((b) => {
            const bl = b.category.toLowerCase();
            return (
              bl === lower ||
              lower.includes(bl) ||
              bl.includes(lower) ||
              bl
                .split(/[^a-z0-9]+/)
                .filter((t) => t.length >= 3 && t !== 'and')
                .some((tok) => lower.includes(tok))
            );
          });
        });
        if (!unbudgeted.length) return null;
        return (
          <div className="fs-panel p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-medium text-[#F5F7F5]">
                  Other Recorded Category Spending (This Month)
                </h3>
                <p className="text-xs text-[#68736C]">
                  Expenses recorded across categories that do not have a monthly budget limit yet
                </p>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
              {unbudgeted.map((u) => (
                <div
                  key={u.category_id || u.category_name}
                  className="p-3.5 rounded-xl border border-white/[0.08] bg-[#0D1210] flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[#F5F7F5] truncate">{u.category_name}</p>
                    <p className="text-sm font-medium text-[#A78BFA] tabular-nums mt-0.5">
                      {formatINR(u.total_amount)}
                      <span className="text-[11px] font-normal text-[#68736C] ml-1.5">
                        ({u.transaction_count} txn{u.transaction_count === 1 ? '' : 's'})
                      </span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingItem(null);
                      setAvailableCategories((prev) =>
                        Array.from(new Set([u.category_name, ...prev]))
                      );
                      setCategory(u.category_name);
                      setLimitInput('');
                      setFormError(null);
                      setBudgetModal(true);
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-[#8BEE42]/10 border border-[#8BEE42]/25 text-[11px] font-medium text-[#8BEE42] hover:bg-[#8BEE42]/20 shrink-0"
                  >
                    + Set Budget
                  </button>
                </div>
              ))}
            </div>
          </div>
        );
      })()}

      <Modal
        open={budgetModal}
        onClose={() => setBudgetModal(false)}
        title={editingItem ? 'Edit Budget' : 'Add Budget'}
        subtitle="Set a monthly INR limit for an expense category"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label htmlFor="budget-category" className="block text-xs font-medium text-[#A0AAA4] mb-1.5">
              Category
            </label>
            <select
              id="budget-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full h-10 rounded-xl border border-white/[0.08] bg-[#0D1210] px-3 text-sm text-[#F5F7F5]"
            >
              {availableCategories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="budget-limit" className="block text-xs font-medium text-[#A0AAA4] mb-1.5">
              Monthly Limit (INR)
            </label>
            <input
              id="budget-limit"
              type="number"
              min="1"
              step="any"
              value={limitInput}
              onChange={(e) => setLimitInput(e.target.value)}
              placeholder="e.g. 12000"
              className="w-full h-10 rounded-xl border border-white/[0.08] bg-[#0D1210] px-3 text-sm text-[#F5F7F5]"
            />
          </div>
          {formError && <p className="text-xs text-[#FF7A7A]">{formError}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setBudgetModal(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm">
              Save Budget
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmDeleteItem)}
        title={`Delete "${confirmDeleteItem?.category ?? ''}" budget?`}
        description="Your underlying expense transactions remain intact, and you can recreate a category limit anytime."
        confirmLabel="Delete Budget"
        onCancel={() => setConfirmDeleteItem(null)}
        onConfirm={confirmDeleteAction}
      />
    </div>
  );
};
