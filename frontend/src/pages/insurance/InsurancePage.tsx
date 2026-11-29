import React, { useEffect, useMemo, useState } from 'react';
import { Bell, BellOff, CheckCircle2, CreditCard, Edit3, Plus, Shield, ShieldCheck, Trash2 } from 'lucide-react';
import { formatDate, formatINR } from '../../lib/formatters';
import {
  InsurancePolicyItem,
  loadInsurancePolicies,
  saveInsurancePolicies,
} from '../../lib/workspaceStore';
import { billsApi } from '../../services/billsApi';
import { financeApi } from '../../services/financeApi';
import { FinancialAccount } from '../../types/finance';
import { Badge } from '../../components/common/Badge';
import { useToast } from '../../components/ui/ToastProvider';
import { Button, ConfirmDialog, Modal, PageHeader } from '../../components/ui/Primitives';

const POLICY_TYPES: InsurancePolicyItem['policyType'][] = [
  'Health',
  'Life',
  'Vehicle',
  'Home',
  'Other',
];

const FREQUENCIES: InsurancePolicyItem['frequency'][] = ['Monthly', 'Half-yearly', 'Yearly'];

const BILL_FREQ_MAP: Record<InsurancePolicyItem['frequency'], 'monthly' | 'half_yearly' | 'yearly'> = {
  Monthly: 'monthly',
  'Half-yearly': 'half_yearly',
  Yearly: 'yearly',
};

function advancePolicyRenewal(dateIso: string, freq: InsurancePolicyItem['frequency']): string {
  const base = new Date(dateIso || Date.now());
  if (Number.isNaN(base.getTime())) return new Date().toISOString().slice(0, 10);
  const months = freq === 'Yearly' ? 12 : freq === 'Half-yearly' ? 6 : 1;
  base.setMonth(base.getMonth() + months);
  return base.toISOString().slice(0, 10);
}

export const InsurancePage: React.FC = () => {
  const { pushToast } = useToast();
  const [policies, setPolicies] = useState<InsurancePolicyItem[]>(() => loadInsurancePolicies());
  const [accounts, setAccounts] = useState<FinancialAccount[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<InsurancePolicyItem | null>(null);

  const [provider, setProvider] = useState('');
  const [policyType, setPolicyType] = useState<InsurancePolicyItem['policyType']>('Health');
  const [policyNumber, setPolicyNumber] = useState('');
  const [premium, setPremium] = useState('');
  const [frequency, setFrequency] = useState<InsurancePolicyItem['frequency']>('Yearly');
  const [nextRenewal, setNextRenewal] = useState('');
  const [coverage, setCoverage] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  // Pay Premium modal state
  const [payingPolicy, setPayingPolicy] = useState<InsurancePolicyItem | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payAccountId, setPayAccountId] = useState('');
  const [payMethod, setPayMethod] = useState('upi');
  const [payDate, setPayDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [paySubmitting, setPaySubmitting] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [confirmDeletePolicy, setConfirmDeletePolicy] = useState<InsurancePolicyItem | null>(null);
  const [deletingPolicyId, setDeletingPolicyId] = useState<string | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  useEffect(() => {
    const syncPolicies = () => setPolicies(loadInsurancePolicies());
    window.addEventListener('fs:workspace-user-changed', syncPolicies);
    return () => window.removeEventListener('fs:workspace-user-changed', syncPolicies);
  }, []);

  useEffect(() => {
    if (import.meta.env.MODE === 'test') return;
    let mounted = true;
    (async () => {
      try {
        const [accRes, billsRes] = await Promise.allSettled([
          financeApi.listAccounts(false),
          billsApi.listBills({ bill_category: 'insurance', page_size: 50 }),
        ]);
        if (!mounted) return;
        if (accRes.status === 'fulfilled' && Array.isArray(accRes.value)) {
          const usable = accRes.value.filter(
            (a) => a.status === 'active' && a.account_type !== 'loan_liability'
          );
          setAccounts(usable);
          if (usable.length > 0) setPayAccountId(usable[0].id);
        }
        if (billsRes.status === 'fulfilled') {
          const existingBills = billsRes.value.items || [];
          let changed = false;
          const nextPolicies = await Promise.all(
            loadInsurancePolicies().map(async (p) => {
              const maskedRef =
                p.policyNumber.length > 4 ? `••••${p.policyNumber.slice(-4)}` : p.policyNumber;
              const matched = existingBills.find(
                (b) =>
                  b.id === p.linkedBillId ||
                  (b.account_reference && b.account_reference === maskedRef) ||
                  b.provider_name?.toLowerCase() === p.provider.toLowerCase()
              );
              if (matched) {
                if (p.linkedBillId !== matched.id || p.reminderEnabled !== matched.reminder_enabled) {
                  changed = true;
                  return {
                    ...p,
                    linkedBillId: matched.id,
                    reminderEnabled: matched.reminder_enabled,
                  };
                }
                return p;
              }
              try {
                const created = await billsApi.createBill({
                  bill_name: `${p.provider} (${p.policyType} Insurance)`,
                  bill_category: 'insurance',
                  provider_name: p.provider,
                  account_reference: maskedRef,
                  bill_type: 'recurring',
                  frequency: BILL_FREQ_MAP[p.frequency],
                  expected_amount: String(p.premium),
                  due_date: p.nextRenewal,
                  reminder_enabled: p.reminderEnabled !== false,
                  reminder_days_before: [7, 3, 1, 0],
                  notification_channels: { in_app: true, email: true, sms: false },
                  description: `${p.policyType} policy coverage ${formatINR(p.coverage)}`,
                });
                changed = true;
                return { ...p, linkedBillId: created.id, reminderEnabled: created.reminder_enabled };
              } catch {
                return p;
              }
            })
          );
          if (mounted && changed) {
            setPolicies(nextPolicies);
            saveInsurancePolicies(nextPolicies);
            window.dispatchEvent(new Event('fs:notifications-changed'));
          }
        }
      } catch {
        // Offline safe
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const totals = useMemo(() => {
    const annualPremiums = policies.reduce((sum, p) => {
      if (p.frequency === 'Yearly') return sum + p.premium;
      if (p.frequency === 'Half-yearly') return sum + p.premium * 2;
      return sum + p.premium * 12;
    }, 0);
    const totalCover = policies.reduce((sum, p) => sum + p.coverage, 0);
    const nextDue = policies.slice().sort((a, b) => a.nextRenewal.localeCompare(b.nextRenewal))[0];
    return { annualPremiums, totalCover, nextDue: nextDue?.nextRenewal || null };
  }, [policies]);

  const openCreate = () => {
    setEditing(null);
    setProvider('');
    setPolicyType('Health');
    setPolicyNumber('');
    setPremium('');
    setFrequency('Yearly');
    setNextRenewal(new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10));
    setCoverage('');
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (p: InsurancePolicyItem) => {
    setEditing(p);
    setProvider(p.provider);
    setPolicyType(p.policyType);
    setPolicyNumber(p.policyNumber);
    setPremium(String(p.premium));
    setFrequency(p.frequency);
    setNextRenewal(p.nextRenewal);
    setCoverage(String(p.coverage));
    setFormError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const premVal = parseFloat(premium.replace(/,/g, ''));
    const covVal = parseFloat(coverage.replace(/,/g, ''));
    if (!provider.trim() || !policyNumber.trim() || !nextRenewal) {
      setFormError('Fill in provider, policy number, and renewal date.');
      return;
    }
    if (!Number.isFinite(premVal) || premVal <= 0 || !Number.isFinite(covVal) || covVal <= 0) {
      setFormError('Enter valid positive numbers for premium and coverage.');
      return;
    }

    let linkedBillId = editing?.linkedBillId;
    const maskedRef =
      policyNumber.trim().length > 4
        ? `••••${policyNumber.trim().slice(-4)}`
        : policyNumber.trim();
    setSavingPolicy(true);
    let dispatchedReminders = 0;
    try {
      if (import.meta.env.MODE !== 'test') {
        try {
          const billPayload = {
            bill_name: `${provider.trim()} (${policyType} Insurance)`,
            bill_category: 'insurance',
            provider_name: provider.trim(),
            account_reference: maskedRef,
            bill_type: 'recurring',
            frequency: BILL_FREQ_MAP[frequency],
            expected_amount: String(Math.round(premVal)),
            due_date: nextRenewal,
            reminder_enabled: editing?.reminderEnabled !== false,
            reminder_days_before: [7, 3, 1, 0],
            notification_channels: { in_app: true, email: true, sms: false },
            description: `${policyType} policy coverage ${formatINR(Math.round(covVal))}`,
          };
          if (linkedBillId) {
            await billsApi.updateBill(linkedBillId, billPayload);
          } else {
            const createdBill = await billsApi.createBill(billPayload);
            linkedBillId = createdBill.id;
          }
          const proc = await Promise.resolve(billsApi.processReminders?.()).catch(() => null);
          dispatchedReminders = proc?.processed_count || 0;
          window.dispatchEvent(new Event('fs:notifications-changed'));
        } catch {
          // Non-blocking fallback when offline
        }
      }

      const updated = editing
        ? policies.map((p) =>
            p.id === editing.id
              ? {
                  ...p,
                  provider: provider.trim(),
                  policyType,
                  policyNumber: policyNumber.trim(),
                  premium: Math.round(premVal),
                  frequency,
                  nextRenewal,
                  coverage: Math.round(covVal),
                  linkedBillId,
                }
              : p
          )
        : [
            ...policies,
            {
              id: `ins-${Date.now()}`,
              provider: provider.trim(),
              policyType,
              policyNumber: policyNumber.trim(),
              premium: Math.round(premVal),
              frequency,
              nextRenewal,
              coverage: Math.round(covVal),
              linkedBillId,
              reminderEnabled: true,
            },
          ];

      setPolicies(updated);
      saveInsurancePolicies(updated);
      setModalOpen(false);
      pushToast({
        tone: 'success',
        title: editing ? `Updated ${provider.trim()}` : `Added ${provider.trim()}`,
        description:
          dispatchedReminders > 0
            ? `${dispatchedReminders} due renewal reminder sent to Notifications.`
            : 'Synced policy renewal reminder schedule to Reminders & Notifications.',
      });
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleDelete = (policy: InsurancePolicyItem) => {
    setConfirmDeletePolicy(policy);
  };

  const confirmDeletePolicyAction = async () => {
    if (!confirmDeletePolicy) return;
    const target = confirmDeletePolicy;
    setDeleteBusy(true);
    setConfirmDeletePolicy(null);
    setDeletingPolicyId(target.id);
    if (import.meta.env.MODE !== 'test' && target.linkedBillId) {
      try {
        await billsApi.archiveBill(target.linkedBillId);
        window.dispatchEvent(new Event('fs:notifications-changed'));
      } catch {
        // ignore offline
      }
    }
    window.setTimeout(() => {
      const updated = policies.filter((p) => p.id !== target.id);
      setPolicies(updated);
      saveInsurancePolicies(updated);
      setDeletingPolicyId(null);
      setDeleteBusy(false);
      pushToast({
        tone: 'info',
        title: `Removed ${target.provider} Policy`,
        description: `${target.policyType} insurance policy deleted.`,
      });
      window.dispatchEvent(new Event('fs:notifications-changed'));
    }, 220);
  };

  const handleToggleReminder = async (p: InsurancePolicyItem) => {
    const nextEnabled = p.reminderEnabled === false;
    if (import.meta.env.MODE !== 'test' && p.linkedBillId) {
      try {
        await billsApi.updateReminders(p.linkedBillId, { reminder_enabled: nextEnabled });
        if (nextEnabled) {
          await Promise.resolve(billsApi.processReminders?.()).catch(() => null);
        }
        window.dispatchEvent(new Event('fs:notifications-changed'));
      } catch {
        // ignore offline
      }
    }
    const updated = policies.map((item) =>
      item.id === p.id ? { ...item, reminderEnabled: nextEnabled } : item
    );
    setPolicies(updated);
    saveInsurancePolicies(updated);
    pushToast({
      tone: 'info',
      title: `Reminders ${nextEnabled ? 'enabled' : 'paused'} for ${p.provider}`,
    });
  };

  const openPayModal = (p: InsurancePolicyItem) => {
    setPayingPolicy(p);
    setPayAmount(String(p.premium));
    setPayDate(new Date().toISOString().slice(0, 10));
    setPayError(null);
    if (!payAccountId && accounts.length > 0) {
      setPayAccountId(accounts[0].id);
    }
  };

  const handlePayPremium = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingPolicy || paySubmitting) return;
    const amt = parseFloat(payAmount.replace(/,/g, ''));
    if (!Number.isFinite(amt) || amt <= 0) {
      setPayError('Enter a valid premium amount above ₹0.');
      return;
    }
    if (!payAccountId && accounts.length > 0) {
      setPayError('Select an account to pay from.');
      return;
    }

    setPaySubmitting(true);
    setPayError(null);
    try {
      const nextDue = advancePolicyRenewal(payingPolicy.nextRenewal, payingPolicy.frequency);
      if (import.meta.env.MODE !== 'test' && payAccountId) {
        if (payingPolicy.linkedBillId) {
          await billsApi.recordPayment(payingPolicy.linkedBillId, {
            amount_paid: amt.toFixed(2),
            payment_date: payDate,
            financial_account_id: payAccountId,
            payment_method: payMethod,
            notes: `${payingPolicy.policyType} insurance premium (${payingPolicy.policyNumber})`,
            mark_as_fully_paid: true,
          });
          await billsApi.updateBill(payingPolicy.linkedBillId, { due_date: nextDue }).catch(() => {});
        } else {
          const cats = await financeApi.listCategories('expense').catch(() => []);
          const insCat = cats.find((c) => c.name.toLowerCase() === 'insurance');
          await financeApi.createTransaction({
            account_id: payAccountId,
            transaction_type: 'expense',
            amount: amt.toFixed(2),
            category_id: insCat?.id || null,
            description: `Insurance Premium: ${payingPolicy.provider} (${payingPolicy.policyType})`,
            merchant_payee: payingPolicy.provider,
            transaction_date: payDate,
            notes: `Policy ${payingPolicy.policyNumber} via ${payMethod.toUpperCase()}`,
          });
        }
        window.dispatchEvent(new Event('fs:notifications-changed'));
      }

      const updated = policies.map((item) =>
        item.id === payingPolicy.id
          ? {
              ...item,
              nextRenewal: nextDue,
              lastPaidDate: payDate,
              paidCount: (item.paidCount || 0) + 1,
            }
          : item
      );
      setPolicies(updated);
      saveInsurancePolicies(updated);
      const paidName = payingPolicy.provider;
      setPayingPolicy(null);
      pushToast({
        tone: 'success',
        title: `Paid ${formatINR(amt)} for ${paidName}`,
        description: `Recorded in Transactions & Budgets. Next renewal: ${formatDate(nextDue)}.`,
      });
    } catch (err: unknown) {
      setPayError(err instanceof Error ? err.message : 'Failed to record insurance premium payment.');
    } finally {
      setPaySubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Insurance"
        subtitle="Track Health, Life, Vehicle & Home policies with masked policy numbers and renewal alerts"
        actions={
          <Button variant="primary" size="sm" onClick={openCreate} icon={<Plus className="w-4 h-4" />}>
            Add Policy
          </Button>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="fs-panel p-4 sm:p-5">
          <p className="text-xs text-[#A0AAA4]">Annual Premiums</p>
          <p className="mt-1.5 text-2xl font-medium tracking-tight text-[#F5F7F5] tabular-nums">
            {formatINR(totals.annualPremiums)}
          </p>
        </div>
        <div className="fs-panel p-4 sm:p-5">
          <p className="text-xs text-[#A0AAA4]">Total Coverage</p>
          <p className="mt-1.5 text-2xl font-medium tracking-tight text-[#36D98A] tabular-nums">
            {formatINR(totals.totalCover)}
          </p>
        </div>
        <div className="fs-panel p-4 sm:p-5">
          <p className="text-xs text-[#A0AAA4]">Next Renewal</p>
          <p className="mt-1.5 text-2xl font-medium tracking-tight text-[#8BEE42]">
            {totals.nextDue ? formatDate(totals.nextDue) : 'None'}
          </p>
        </div>
      </div>

      {policies.length === 0 ? (
        <div className="fs-panel p-10 text-center space-y-3">
          <Shield className="w-8 h-8 text-[#68736C] mx-auto" />
          <h3 className="text-sm font-medium text-[#F5F7F5]">No insurance policies yet</h3>
          <p className="text-xs text-[#A0AAA4]">
            Add your Health, Life, Vehicle, or Home policy to track coverage, premiums, and renewal reminders.
          </p>
          <Button variant="primary" size="sm" onClick={openCreate}>
            Add your first policy
          </Button>
        </div>
      ) : (
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {policies.map((p) => {
          const masked = p.policyNumber.length > 4 ? `••••${p.policyNumber.slice(-4)}` : p.policyNumber;
          const paidCount = p.paidCount || 0;
          const monthsPerCycle = p.frequency === 'Yearly' ? 12 : p.frequency === 'Half-yearly' ? 6 : 1;
          const monthsPaid = paidCount * monthsPerCycle;
          const totalPaidAmt = paidCount * p.premium;
          const annualPremiumCost = Math.round(
            p.premium * (p.frequency === 'Yearly' ? 1 : p.frequency === 'Half-yearly' ? 2 : 12)
          );
          const coverageMultiplier =
            annualPremiumCost > 0 ? Math.round(p.coverage / annualPremiumCost) : 0;
          const effectiveCostPct =
            p.coverage > 0 ? ((annualPremiumCost / p.coverage) * 100).toFixed(2) : '0.00';
          const paidToCoverPct =
            totalPaidAmt > 0 && p.coverage > 0
              ? ((totalPaidAmt / p.coverage) * 100).toFixed(3)
              : null;
          const coveredMonthsLabel =
            monthsPaid === 0
              ? 'Not recorded yet'
              : `${monthsPaid} mo (${paidCount} ${paidCount === 1 ? 'cycle' : 'cycles'})`;
          const cycleDaysTotal = monthsPerCycle * 30;
          const daysUntilRenewal = Math.ceil(
            (new Date(p.nextRenewal).getTime() - Date.now()) / 86400000
          );
          const cycleProgressPct =
            paidCount > 0 && Number.isFinite(daysUntilRenewal)
              ? Math.max(8, Math.min(100, Math.round(((cycleDaysTotal - Math.max(0, daysUntilRenewal)) / cycleDaysTotal) * 100)))
              : 0;

          return (
            <div
              key={p.id}
              className={`fs-panel relative p-5 flex flex-col gap-3 overflow-hidden transition-all duration-200 ${
                deletingPolicyId === p.id
                  ? 'opacity-0 scale-95 pointer-events-none'
                  : 'opacity-100 scale-100'
              }`}
            >
              <div className="absolute left-4 right-4 top-0 h-[2px] rounded-full bg-gradient-to-r from-[#A78BFA] to-[#8BEE42] opacity-70" />
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="w-8 h-8 rounded-lg bg-[#36D98A]/15 text-[#36D98A] grid place-items-center shrink-0">
                    <Shield className="w-4 h-4" />
                  </span>
                  <div>
                    <h3 className="text-sm font-medium text-[#F5F7F5]">{p.provider}</h3>
                    <p className="text-xs text-[#68736C]">{p.policyType} insurance</p>
                  </div>
                </div>
                <Badge variant="neutral">{masked}</Badge>
              </div>

              <div className="flex items-baseline justify-between gap-2">
                <div className="text-xl font-medium text-[#F5F7F5] tabular-nums">
                  {formatINR(p.coverage)}{' '}
                  <span className="text-xs font-normal text-[#68736C]">cover</span>
                </div>
                <span
                  className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#8BEE42]/12 text-[#8BEE42] border border-[#8BEE42]/25 tabular-nums"
                  title="Sum assured covered per rupee of annual premium"
                >
                  {coverageMultiplier}× protection
                </span>
              </div>

              {/* Coverage Term Progress */}
              <div>
                <div className="flex items-center justify-between text-[11px] text-[#68736C] mb-1">
                  <span className="inline-flex items-center gap-1">
                    {paidCount > 0 ? (
                      <>
                        <ShieldCheck className="w-3 h-3 text-[#36D98A]" />
                        <span className="text-[#36D98A]">Protected through {formatDate(p.nextRenewal)}</span>
                      </>
                    ) : (
                      <span>Awaiting first premium payment</span>
                    )}
                  </span>
                  <span className="tabular-nums text-[#A0AAA4]">{effectiveCostPct}%/yr cost</span>
                </div>
                <div className="fs-bar">
                  <i style={{ width: `${paidCount > 0 ? cycleProgressPct : 6}%`, background: paidCount > 0 ? '#36D98A' : '#5B9CFF' }} />
                </div>
              </div>

              <div className="space-y-1.5 text-xs text-[#A0AAA4]">
                <div className="flex justify-between">
                  <span>Premium</span>
                  <span className="text-[#F5F7F5] font-medium tabular-nums">
                    {formatINR(p.premium)} / {p.frequency.toLowerCase()}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Months Paid</span>
                  <span className={`font-medium tabular-nums ${paidCount > 0 ? 'text-[#8BEE42]' : 'text-[#68736C]'}`}>
                    {coveredMonthsLabel}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Total Premiums Paid</span>
                  <span className="text-[#36D98A] font-medium tabular-nums">
                    {formatINR(totalPaidAmt)}
                    {paidToCoverPct ? (
                      <span className="text-[10px] text-[#68736C] font-normal ml-1">
                        ({paidToCoverPct}% of cover)
                      </span>
                    ) : null}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Next Renewal</span>
                  <span className="text-[#F5F7F5] font-medium">{formatDate(p.nextRenewal)}</span>
                </div>
                {p.lastPaidDate && (
                  <div className="flex justify-between">
                    <span>Last Paid On</span>
                    <span className="text-[#A0AAA4] font-medium inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3 text-[#36D98A]" />
                      {formatDate(p.lastPaidDate)}
                    </span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/[0.08] mt-auto">
                <button
                  type="button"
                  onClick={() => openPayModal(p)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#8BEE42]/12 border border-[#8BEE42]/30 text-xs font-medium text-[#8BEE42] hover:bg-[#8BEE42]/20"
                >
                  <CreditCard className="w-3 h-3" />
                  <span>Pay Premium</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleToggleReminder(p)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs ${
                    p.reminderEnabled !== false
                      ? 'border-[#36D98A]/30 bg-[#36D98A]/10 text-[#36D98A]'
                      : 'border-white/[0.08] text-[#68736C]'
                  }`}
                  title="Toggle due-date reminder alerts"
                >
                  {p.reminderEnabled !== false ? (
                    <Bell className="w-3 h-3" />
                  ) : (
                    <BellOff className="w-3 h-3" />
                  )}
                  <span>{p.reminderEnabled !== false ? 'Alerts On' : 'Paused'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => openEdit(p)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-white/[0.08] text-xs text-[#A0AAA4] hover:text-[#F5F7F5]"
                >
                  <Edit3 className="w-3 h-3" />
                  <span>Edit</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(p)}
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

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Policy' : 'Add Insurance Policy'}
      >
        <form onSubmit={handleSave} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="ins-provider" className="block text-xs font-medium text-[#A0AAA4] mb-1">
                Provider
              </label>
              <input
                id="ins-provider"
                type="text"
                value={provider}
                onChange={(e) => setProvider(e.target.value)}
                placeholder="e.g. Star Health"
                className="w-full h-10 rounded-xl border border-white/[0.08] bg-[#0D1210] px-3 text-sm text-[#F5F7F5]"
              />
            </div>
            <div>
              <label htmlFor="ins-type" className="block text-xs font-medium text-[#A0AAA4] mb-1">
                Policy Type
              </label>
              <select
                id="ins-type"
                value={policyType}
                onChange={(e) => setPolicyType(e.target.value as InsurancePolicyItem['policyType'])}
                className="w-full h-10 rounded-xl border border-white/[0.08] bg-[#0D1210] px-3 text-sm text-[#F5F7F5]"
              >
                {POLICY_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="ins-number" className="block text-xs font-medium text-[#A0AAA4] mb-1">
              Policy Number
            </label>
            <input
              id="ins-number"
              type="text"
              value={policyNumber}
              onChange={(e) => setPolicyNumber(e.target.value)}
              placeholder="e.g. SH88231742"
              className="w-full h-10 rounded-xl border border-white/[0.08] bg-[#0D1210] px-3 text-sm text-[#F5F7F5]"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="ins-prem" className="block text-xs font-medium text-[#A0AAA4] mb-1">
                Premium (INR)
              </label>
              <input
                id="ins-prem"
                type="number"
                value={premium}
                onChange={(e) => setPremium(e.target.value)}
                className="w-full h-10 rounded-xl border border-white/[0.08] bg-[#0D1210] px-3 text-sm text-[#F5F7F5]"
              />
            </div>
            <div>
              <label htmlFor="ins-freq" className="block text-xs font-medium text-[#A0AAA4] mb-1">
                Frequency
              </label>
              <select
                id="ins-freq"
                value={frequency}
                onChange={(e) => setFrequency(e.target.value as InsurancePolicyItem['frequency'])}
                className="w-full h-10 rounded-xl border border-white/[0.08] bg-[#0D1210] px-3 text-sm text-[#F5F7F5]"
              >
                {FREQUENCIES.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="ins-cover" className="block text-xs font-medium text-[#A0AAA4] mb-1">
                Coverage (INR)
              </label>
              <input
                id="ins-cover"
                type="number"
                value={coverage}
                onChange={(e) => setCoverage(e.target.value)}
                className="w-full h-10 rounded-xl border border-white/[0.08] bg-[#0D1210] px-3 text-sm text-[#F5F7F5]"
              />
            </div>
            <div>
              <label htmlFor="ins-renew" className="block text-xs font-medium text-[#A0AAA4] mb-1">
                Next Renewal
              </label>
              <input
                id="ins-renew"
                type="date"
                value={nextRenewal}
                onChange={(e) => setNextRenewal(e.target.value)}
                className="w-full h-10 rounded-xl border border-white/[0.08] bg-[#0D1210] px-3 text-sm text-[#F5F7F5]"
              />
            </div>
          </div>
          {formError && <p className="text-xs text-[#FF7A7A]">{formError}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" loading={savingPolicy}>
              Save Policy
            </Button>
          </div>
        </form>
      </Modal>

      {/* Pay Premium Modal */}
      <Modal
        open={!!payingPolicy}
        onClose={() => setPayingPolicy(null)}
        title={`Pay Premium — ${payingPolicy?.provider || ''}`}
        subtitle="Records an Insurance expense in your ledger, updates Budgets, and advances renewal"
      >
        <form onSubmit={(e) => void handlePayPremium(e)} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="ins-pay-amt" className="block text-xs font-medium text-[#A0AAA4] mb-1">
                Premium Amount (INR)
              </label>
              <input
                id="ins-pay-amt"
                type="number"
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                className="w-full h-10 rounded-xl border border-white/[0.08] bg-[#0D1210] px-3 text-sm text-[#F5F7F5]"
              />
            </div>
            <div>
              <label htmlFor="ins-pay-date" className="block text-xs font-medium text-[#A0AAA4] mb-1">
                Payment Date
              </label>
              <input
                id="ins-pay-date"
                type="date"
                value={payDate}
                onChange={(e) => setPayDate(e.target.value)}
                className="w-full h-10 rounded-xl border border-white/[0.08] bg-[#0D1210] px-3 text-sm text-[#F5F7F5]"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="ins-pay-acc" className="block text-xs font-medium text-[#A0AAA4] mb-1">
                Payment Account
              </label>
              <select
                id="ins-pay-acc"
                value={payAccountId}
                onChange={(e) => setPayAccountId(e.target.value)}
                className="w-full h-10 rounded-xl border border-white/[0.08] bg-[#0D1210] px-3 text-sm text-[#F5F7F5]"
              >
                {accounts.length === 0 ? (
                  <option value="">No funded accounts</option>
                ) : (
                  accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({formatINR(a.current_balance)})
                    </option>
                  ))
                )}
              </select>
            </div>
            <div>
              <label htmlFor="ins-pay-method" className="block text-xs font-medium text-[#A0AAA4] mb-1">
                Method
              </label>
              <select
                id="ins-pay-method"
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value)}
                className="w-full h-10 rounded-xl border border-white/[0.08] bg-[#0D1210] px-3 text-sm text-[#F5F7F5]"
              >
                <option value="upi">UPI</option>
                <option value="net_banking">NetBanking</option>
                <option value="debit_card">Debit Card</option>
                <option value="credit_card">Credit Card</option>
              </select>
            </div>
          </div>

          {payError && <p className="text-xs text-[#FF7A7A]">{payError}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setPayingPolicy(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" loading={paySubmitting}>
              Record Premium Payment
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmDeletePolicy)}
        title={`Remove "${confirmDeletePolicy?.provider ?? ''}" Policy?`}
        description="This deletes the policy tracker and pauses upcoming renewal reminders. Past recorded ledger transactions remain intact."
        confirmLabel="Delete Policy"
        loading={deleteBusy}
        onCancel={() => setConfirmDeletePolicy(null)}
        onConfirm={() => void confirmDeletePolicyAction()}
      />
    </div>
  );
};
