import React, { useEffect, useMemo, useState } from 'react';
import { Edit3, Plus, Target, Trash2 } from 'lucide-react';
import { formatDate, formatINR } from '../../lib/formatters';
import {
  loadSavingsGoals,
  saveSavingsGoals,
  SavingsGoalItem,
} from '../../lib/workspaceStore';
import { Badge } from '../../components/common/Badge';
import { Button, ConfirmDialog, Modal, PageHeader } from '../../components/ui/Primitives';
import { useToast } from '../../components/ui/ToastProvider';

const GOAL_COLORS = ['#8BEE42', '#5B9CFF', '#A78BFA', '#36D98A'];

export const GoalsPage: React.FC = () => {
  const { pushToast } = useToast();
  const [goals, setGoals] = useState<SavingsGoalItem[]>(() => loadSavingsGoals());
  const [confirmDeleteGoal, setConfirmDeleteGoal] = useState<SavingsGoalItem | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    const syncUserGoals = () => setGoals(loadSavingsGoals());
    window.addEventListener('fs:workspace-user-changed', syncUserGoals);
    return () => window.removeEventListener('fs:workspace-user-changed', syncUserGoals);
  }, []);

  const [goalModalOpen, setGoalModalOpen] = useState(false);
  const [editingGoal, setEditingGoal] = useState<SavingsGoalItem | null>(null);
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [saved, setSaved] = useState('0');
  const [targetDate, setTargetDate] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const [contribGoal, setContribGoal] = useState<SavingsGoalItem | null>(null);
  const [contribMode, setContribMode] = useState<'add' | 'withdraw'>('add');
  const [contribAmount, setContribAmount] = useState('');
  const [contribError, setContribError] = useState<string | null>(null);
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);

  const totals = useMemo(() => {
    const totalSaved = goals.reduce((s, g) => s + g.saved, 0);
    const totalTarget = goals.reduce((s, g) => s + g.target, 0);
    return { totalSaved, totalTarget, count: goals.length };
  }, [goals]);

  const openCreate = () => {
    setEditingGoal(null);
    setName('');
    setTarget('');
    setSaved('0');
    setTargetDate(new Date(Date.now() + 180 * 86400000).toISOString().slice(0, 10));
    setFormError(null);
    setGoalModalOpen(true);
  };

  const openEdit = (g: SavingsGoalItem) => {
    setEditingGoal(g);
    setName(g.name);
    setTarget(String(g.target));
    setSaved(String(g.saved));
    setTargetDate(g.targetDate);
    setFormError(null);
    setGoalModalOpen(true);
  };

  const handleSaveGoal = (e: React.FormEvent) => {
    e.preventDefault();
    const targetNum = parseFloat(target.replace(/,/g, ''));
    const savedNum = parseFloat(saved.replace(/,/g, '') || '0');
    if (!name.trim()) {
      setFormError('Enter a goal name.');
      return;
    }
    if (!Number.isFinite(targetNum) || targetNum <= 0) {
      setFormError('Enter a target amount above ₹0.');
      return;
    }
    if (!Number.isFinite(savedNum) || savedNum < 0) {
      setFormError('Saved amount cannot be negative.');
      return;
    }
    if (!targetDate) {
      setFormError('Select a target date.');
      return;
    }

    const updated = editingGoal
      ? goals.map((g) =>
        g.id === editingGoal.id
          ? {
            ...g,
            name: name.trim(),
            target: Math.round(targetNum),
            saved: Math.round(savedNum),
            targetDate,
          }
          : g
      )
      : [
        ...goals,
        {
          id: `g-${Date.now()}`,
          name: name.trim(),
          target: Math.round(targetNum),
          saved: Math.round(savedNum),
          targetDate,
          color: GOAL_COLORS[goals.length % GOAL_COLORS.length],
          history: [],
        },
      ];

    setGoals(updated);
    saveSavingsGoals(updated);
    setGoalModalOpen(false);
  };

  const handleDelete = (goal: SavingsGoalItem) => {
    setConfirmDeleteGoal(goal);
  };

  const confirmDeleteAction = () => {
    if (!confirmDeleteGoal) return;
    const goal = confirmDeleteGoal;
    setConfirmDeleteGoal(null);
    setDeletingId(goal.id);
    window.setTimeout(() => {
      const updated = goals.filter((g) => g.id !== goal.id);
      setGoals(updated);
      saveSavingsGoals(updated);
      setDeletingId(null);
      pushToast({
        tone: 'info',
        title: `Deleted Savings Goal: ${goal.name}`,
        description: `Removed goal target of ${formatINR(goal.target)}.`,
      });
      window.dispatchEvent(new Event('fs:notifications-changed'));
    }, 220);
  };

  const handleAddContribution = (e: React.FormEvent) => {
    e.preventDefault();
    if (!contribGoal) return;
    const amt = parseFloat(contribAmount.replace(/,/g, ''));
    if (!Number.isFinite(amt) || amt <= 0) {
      setContribError(`Enter a ${contribMode === 'withdraw' ? 'withdrawal' : 'contribution'} amount above ₹0.`);
      return;
    }
    const rounded = Math.round(amt);
    if (contribMode === 'withdraw' && rounded > contribGoal.saved) {
      setContribError(`Cannot withdraw more than current saved amount (${formatINR(contribGoal.saved)}).`);
      return;
    }
    const delta = contribMode === 'withdraw' ? -rounded : rounded;
    const todayIso = new Date().toISOString().slice(0, 10);
    const updated = goals.map((g) =>
      g.id === contribGoal.id
        ? {
          ...g,
          saved: Math.max(0, g.saved + delta),
          history: [...g.history, { date: todayIso, amount: delta }],
        }
        : g
    );
    setGoals(updated);
    saveSavingsGoals(updated);
    setContribGoal(null);
    setContribAmount('');
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Savings Goals"
        subtitle="Track milestones, target dates, monthly pace required, and contribution logs"
        actions={
          <Button variant="primary" size="sm" onClick={openCreate} icon={<Plus className="w-4 h-4" />}>
            Add Goal
          </Button>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="fs-panel p-4 sm:p-5">
          <p className="text-xs text-[#A0AAA4]">Total Saved</p>
          <p className="mt-1.5 text-2xl font-medium tracking-tight text-[#8BEE42] tabular-nums">
            {formatINR(totals.totalSaved)}
          </p>
        </div>
        <div className="fs-panel p-4 sm:p-5">
          <p className="text-xs text-[#A0AAA4]">Combined Targets</p>
          <p className="mt-1.5 text-2xl font-medium tracking-tight text-[#F5F7F5] tabular-nums">
            {formatINR(totals.totalTarget)}
          </p>
        </div>
        <div className="fs-panel p-4 sm:p-5">
          <p className="text-xs text-[#A0AAA4]">Active Goals</p>
          <p className="mt-1.5 text-2xl font-medium tracking-tight text-[#5B9CFF] tabular-nums">
            {totals.count}
          </p>
        </div>
      </div>

      {goals.length === 0 ? (
        <div className="fs-panel p-10 text-center space-y-3">
          <Target className="w-8 h-8 text-[#68736C] mx-auto" />
          <h3 className="text-sm font-medium text-[#F5F7F5]">No savings goals yet</h3>
          <p className="text-xs text-[#A0AAA4]">
            Create a goal to track target dates, monthly saving pace, and contributions for this account.
          </p>
          <Button variant="primary" size="sm" onClick={openCreate}>
            Create your first goal
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {goals.map((g) => {
            const pct = Math.min(100, Math.round((g.saved / Math.max(1, g.target)) * 100));
            const remaining = Math.max(0, g.target - g.saved);
            const now = new Date();
            const targetDt = new Date(g.targetDate);
            const daysLeft = Math.ceil((targetDt.getTime() - now.getTime()) / 86400000);
            const isOverdue = remaining > 0 && Number.isFinite(daysLeft) && daysLeft < 0;
            const monthsLeft = Math.max(
              1,
              (targetDt.getFullYear() - now.getFullYear()) * 12 +
              (targetDt.getMonth() - now.getMonth()) +
              (targetDt.getDate() >= now.getDate() ? 0 : -1)
            );
            const lastContrib = g.history[g.history.length - 1];
            const showHistory = expandedHistoryId === g.id;

            return (
              <div
                key={g.id}
                className={`fs-panel relative p-5 flex flex-col gap-3 overflow-hidden transition-all duration-200 ${deletingId === g.id ? 'opacity-0 scale-95 pointer-events-none' : 'opacity-100 scale-100'
                  }`}
              >
                <div className="absolute left-4 right-4 top-0 h-[2px] rounded-full bg-gradient-to-r from-[#A78BFA] to-[#8BEE42] opacity-70" />
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="w-8 h-8 rounded-lg bg-[#A78BFA]/15 text-[#A78BFA] grid place-items-center shrink-0">
                      <Target className="w-4 h-4" />
                    </span>
                    <div>
                      <h3 className="text-sm font-medium text-[#F5F7F5]">{g.name}</h3>
                      <p className="text-xs text-[#68736C]">
                        Target {formatDate(g.targetDate)}
                        {isOverdue ? ' · Overdue' : remaining > 0 && Number.isFinite(daysLeft) ? ` · ${daysLeft}d left` : ''}
                      </p>
                    </div>
                  </div>
                  <Badge variant={remaining === 0 ? 'success' : isOverdue ? 'danger' : 'info'}>
                    {remaining === 0 ? 'Reached' : `${pct}%`}
                  </Badge>
                </div>

                <div>
                  <div className="text-xl font-medium text-[#F5F7F5] tabular-nums">
                    {formatINR(g.saved)}{' '}
                    <span className="text-xs font-normal text-[#68736C]">of {formatINR(g.target)}</span>
                  </div>
                  <div className="fs-bar mt-2.5">
                    <i style={{ width: `${pct}%`, background: g.color }} />
                  </div>
                </div>

                <div className="space-y-1 text-xs text-[#A0AAA4]">
                  <div className="flex justify-between">
                    <span>Remaining</span>
                    <span className="text-[#F5F7F5] font-medium tabular-nums">{formatINR(remaining)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>{remaining > 0 ? 'Needed / month (approx.)' : 'Status'}</span>
                    <span className="text-[#F5F7F5] font-medium tabular-nums">
                      {remaining > 0 ? formatINR(Math.ceil(remaining / monthsLeft)) : 'Goal reached'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Last activity</span>
                    <span className="text-[#F5F7F5] font-medium tabular-nums">
                      {lastContrib
                        ? `${lastContrib.amount >= 0 ? '+' : '-'}${formatINR(Math.abs(lastContrib.amount))} · ${formatDate(lastContrib.date)}`
                        : 'None yet'}
                    </span>
                  </div>
                </div>

                {g.history.length > 0 && showHistory && (
                  <div className="rounded-xl border border-white/[0.08] bg-[#0D1210] p-2.5 space-y-1.5 text-[11px] max-h-28 overflow-y-auto">
                    {[...g.history].reverse().map((h, idx) => (
                      <div key={`${h.date}-${idx}`} className="flex justify-between text-[#A0AAA4]">
                        <span>{formatDate(h.date)}</span>
                        <span className={h.amount >= 0 ? 'text-[#36D98A] tabular-nums' : 'text-[#FF7A7A] tabular-nums'}>
                          {h.amount >= 0 ? '+' : '-'}
                          {formatINR(Math.abs(h.amount))}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/[0.08] mt-auto">
                  <button
                    type="button"
                    onClick={() => {
                      setContribGoal(g);
                      setContribMode('add');
                      setContribAmount('');
                      setContribError(null);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#8BEE42]/10 border border-[#8BEE42]/30 text-xs font-medium text-[#8BEE42] hover:bg-[#8BEE42]/20"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add Money</span>
                  </button>
                  {g.history.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setExpandedHistoryId(showHistory ? null : g.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-white/[0.08] text-xs text-[#A0AAA4] hover:text-[#F5F7F5]"
                    >
                      <span>{showHistory ? 'Hide Log' : `Log (${g.history.length})`}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openEdit(g)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-white/[0.08] text-xs text-[#A0AAA4] hover:text-[#F5F7F5]"
                  >
                    <Edit3 className="w-3 h-3" />
                    <span>Edit</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(g)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-white/[0.08] text-xs text-[#A0AAA4] hover:text-[#FF7A7A]"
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

      {/* Add/Edit Goal Modal */}
      <Modal
        open={goalModalOpen}
        onClose={() => setGoalModalOpen(false)}
        title={editingGoal ? 'Edit Savings Goal' : 'Add Savings Goal'}
      >
        <form onSubmit={handleSaveGoal} className="space-y-4">
          <div>
            <label htmlFor="goal-name" className="block text-xs font-medium text-[#A0AAA4] mb-1.5">
              Goal Name
            </label>
            <input
              id="goal-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Emergency Fund"
              className="w-full h-10 rounded-xl border border-white/[0.08] bg-[#0D1210] px-3 text-sm text-[#F5F7F5]"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="goal-target" className="block text-xs font-medium text-[#A0AAA4] mb-1.5">
                Target Amount (INR)
              </label>
              <input
                id="goal-target"
                type="number"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                placeholder="300000"
                className="w-full h-10 rounded-xl border border-white/[0.08] bg-[#0D1210] px-3 text-sm text-[#F5F7F5]"
              />
            </div>
            <div>
              <label htmlFor="goal-saved" className="block text-xs font-medium text-[#A0AAA4] mb-1.5">
                Saved So Far (INR)
              </label>
              <input
                id="goal-saved"
                type="number"
                value={saved}
                onChange={(e) => setSaved(e.target.value)}
                className="w-full h-10 rounded-xl border border-white/[0.08] bg-[#0D1210] px-3 text-sm text-[#F5F7F5]"
              />
            </div>
          </div>
          <div>
            <label htmlFor="goal-date" className="block text-xs font-medium text-[#A0AAA4] mb-1.5">
              Target Date
            </label>
            <input
              id="goal-date"
              type="date"
              value={targetDate}
              onChange={(e) => setTargetDate(e.target.value)}
              className="w-full h-10 rounded-xl border border-white/[0.08] bg-[#0D1210] px-3 text-sm text-[#F5F7F5]"
            />
          </div>
          {formError && <p className="text-xs text-[#FF7A7A]">{formError}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setGoalModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm">
              Save Goal
            </Button>
          </div>
        </form>
      </Modal>

      {/* Add / Withdraw Money Modal */}
      <Modal
        open={!!contribGoal}
        onClose={() => setContribGoal(null)}
        title={`${contribMode === 'withdraw' ? 'Withdraw' : 'Add Money'} — ${contribGoal?.name || ''}`}
      >
        <form onSubmit={handleAddContribution} className="space-y-4">
          <div className="inline-flex p-1 rounded-xl bg-[#0D1210] border border-white/[0.08]">
            <button
              type="button"
              onClick={() => {
                setContribMode('add');
                setContribError(null);
              }}
              className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors ${contribMode === 'add' ? 'bg-[#8BEE42]/15 text-[#8BEE42]' : 'text-[#A0AAA4]'
                }`}
            >
              Deposit
            </button>
            <button
              type="button"
              onClick={() => {
                setContribMode('withdraw');
                setContribError(null);
              }}
              className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors ${contribMode === 'withdraw' ? 'bg-[#FF7A7A]/15 text-[#FF7A7A]' : 'text-[#A0AAA4]'
                }`}
            >
              Withdraw
            </button>
          </div>

          <div>
            <label htmlFor="contrib-amount" className="block text-xs font-medium text-[#A0AAA4] mb-1.5">
              {contribMode === 'withdraw' ? 'Withdrawal Amount (INR)' : 'Contribution Amount (INR)'}
            </label>
            <input
              id="contrib-amount"
              type="number"
              value={contribAmount}
              onChange={(e) => setContribAmount(e.target.value)}
              placeholder="e.g. 5000"
              className="w-full h-10 rounded-xl border border-white/[0.08] bg-[#0D1210] px-3 text-sm text-[#F5F7F5]"
            />
            <div className="flex flex-wrap gap-1.5 mt-2">
              {[1000, 5000, 10000, 25000].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setContribAmount(String(preset))}
                  className="px-2.5 py-1 rounded-lg bg-[#17211B] border border-white/[0.08] text-[11px] text-[#A0AAA4] hover:text-[#F5F7F5] hover:border-[#8BEE42]/30"
                >
                  +₹{preset.toLocaleString('en-IN')}
                </button>
              ))}
            </div>
          </div>
          {contribError && <p className="text-xs text-[#FF7A7A]">{contribError}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setContribGoal(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm">
              {contribMode === 'withdraw' ? 'Confirm Withdrawal' : 'Add Contribution'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmDeleteGoal)}
        title={`Delete "${confirmDeleteGoal?.name ?? ''}"?`}
        description="This deletes the savings goal and its milestone log. Account balances remain unchanged."
        confirmLabel="Delete Goal"
        onCancel={() => setConfirmDeleteGoal(null)}
        onConfirm={confirmDeleteAction}
      />
    </div>
  );
};
