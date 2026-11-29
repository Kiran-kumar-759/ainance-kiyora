import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  CreditCard,
  Delete,
  History,
  Lock,
  ShieldAlert,
  Smartphone,
  Wallet,
  XCircle,
} from 'lucide-react';
import { FinSightLogoMark } from '../../components/ui/Primitives';
import { useAuth } from '../../context/AuthContext';
import { formatDate, formatINR } from '../../lib/formatters';
import { upiSimulatorApi } from '../../services/upiSimulatorApi';
import {
  DemoPayment,
  DemoPaymentDirection,
  DemoPaymentSession,
  EligibleUpiAccount,
  EligibleUpiCategory,
} from '../../types/upiSimulator';

interface MobileUpiSimulatorPageProps {
  onNavigate: (view: string) => void;
}

type MobileStep = 'entry' | 'review' | 'pin' | 'processing' | 'receipt' | 'history';

const QUICK_MERCHANTS = [
  { name: 'Swiggy Demo', upi: 'swiggy@okhdfc', direction: 'outgoing' as DemoPaymentDirection },
  { name: 'Metro Mart Demo', upi: 'metromart@oksbi', direction: 'outgoing' as DemoPaymentDirection },
  { name: 'Zomato Demo', upi: 'zomato@okicici', direction: 'outgoing' as DemoPaymentDirection },
  { name: 'Freelance Client', upi: 'client@okaxis', direction: 'incoming' as DemoPaymentDirection },
];

export const MobileUpiSimulatorPage: React.FC<MobileUpiSimulatorPageProps> = ({ onNavigate }) => {
  const { isAuthenticated } = useAuth();
  const urlParams = useMemo(() => {
    if (typeof window === 'undefined') return new URLSearchParams();
    return new URLSearchParams(window.location.search);
  }, []);

  const sessionIdParam = urlParams.get('session');
  const sessionTokenParam = urlParams.get('token');

  const [step, setStep] = useState<MobileStep>('entry');
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [userDisplayName, setUserDisplayName] = useState<string>('');
  const [session, setSession] = useState<DemoPaymentSession | null>(null);
  const [accounts, setAccounts] = useState<EligibleUpiAccount[]>([]);
  const [categories, setCategories] = useState<EligibleUpiCategory[]>([]);
  const [history, setHistory] = useState<DemoPayment[]>([]);

  // Form state
  const [accountId, setAccountId] = useState<string>('');
  const [direction, setDirection] = useState<DemoPaymentDirection>('outgoing');
  const [merchantPayee, setMerchantPayee] = useState<string>('');
  const [simulatedUpiId, setSimulatedUpiId] = useState<string>('');
  const [amount, setAmount] = useState<string>('');
  const [description, setDescription] = useState<string>('');
  const [categoryId, setCategoryId] = useState<string>('');

  // Active transaction state
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => `mob-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const [activePayment, setActivePayment] = useState<DemoPayment | null>(null);
  const [simulatedPinDigits, setSimulatedPinDigits] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const hasTokenOrAuth = Boolean((sessionIdParam && sessionTokenParam) || isAuthenticated);

  const loadContext = useCallback(async () => {
    if (!hasTokenOrAuth) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const ctx = await upiSimulatorApi.getContext(
        { sessionId: sessionIdParam, markConnected: Boolean(sessionTokenParam) },
        sessionTokenParam
      );
      setUserDisplayName(ctx.user_display_name);
      setSession(ctx.session);
      setAccounts(ctx.accounts);
      setCategories(ctx.categories);
      setHistory(ctx.recent_payments);
      if (ctx.accounts.length > 0) {
        const preferred = ctx.session?.selected_account_id;
        const match = preferred && ctx.accounts.find((a) => a.id === preferred);
        setAccountId((prev) => prev || (match ? match.id : ctx.accounts[0].id));
      }
      if (ctx.session?.latest_payment && ['SUCCESSFUL', 'FAILED', 'CANCELLED'].includes(ctx.session.latest_payment.status)) {
        setActivePayment(ctx.session.latest_payment);
        setStep('receipt');
      }
    } catch (err: unknown) {
      setLoadError(
        err instanceof Error ? err.message : 'Unable to authenticate mobile payment session.'
      );
    } finally {
      setLoading(false);
    }
  }, [hasTokenOrAuth, sessionIdParam, sessionTokenParam]);

  useEffect(() => {
    void loadContext();
  }, [loadContext]);

  const selectedAccount = useMemo(
    () => accounts.find((a) => a.id === accountId) || null,
    [accounts, accountId]
  );

  const filteredCategories = useMemo(
    () => categories.filter((c) => c.category_type === (direction === 'incoming' ? 'income' : 'expense')),
    [categories, direction]
  );

  const handleReviewSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    const num = Number(amount);
    if (!accountId) {
      setActionError('Please select a bank account.');
      return;
    }
    if (!merchantPayee.trim()) {
      setActionError('Please enter recipient or merchant name.');
      return;
    }
    if (!/^[A-Za-z0-9._-]{2,64}@[A-Za-z0-9.-]{2,40}$/.test(simulatedUpiId.trim())) {
      setActionError("Enter a valid simulated UPI ID (for example: demo@okhdfc).");
      return;
    }
    if (!amount.trim() || !Number.isFinite(num) || num <= 0) {
      setActionError('Enter a valid amount greater than ₹0.00.');
      return;
    }
    setStep('review');
  };

  const handleConfirmToPin = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setActionError(null);
    try {
      const created = await upiSimulatorApi.initiatePayment(
        {
          session_id: session?.id || sessionIdParam || null,
          account_id: accountId,
          direction,
          amount: Number(amount).toFixed(2),
          currency: 'INR',
          merchant_payee: merchantPayee.trim(),
          simulated_upi_id: simulatedUpiId.trim().toLowerCase(),
          description: description.trim() || null,
          category_id: categoryId || null,
          idempotency_key: idempotencyKey,
        },
        sessionTokenParam
      );
      setActivePayment(created);
      setSimulatedPinDigits('');
      setStep('pin');
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Could not initiate payment.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePinKey = (digit: string) => {
    setActionError(null);
    setSimulatedPinDigits((prev) => (prev.length < 4 ? `${prev}${digit}` : prev));
  };

  const handleCancelCreatedPayment = async () => {
    if (!activePayment || isSubmitting) return;
    setIsSubmitting(true);
    setActionError(null);
    try {
      const cancelled = await upiSimulatorApi.cancelPayment(
        activePayment.id,
        'Cancelled by user before PIN confirmation.',
        sessionTokenParam
      );
      setActivePayment(cancelled);
      setStep('receipt');
      await loadContext();
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Failed to cancel payment.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleProcessOutcome = async (outcome: 'SUCCESSFUL' | 'FAILED') => {
    if (!activePayment || isSubmitting) return;
    if (outcome === 'SUCCESSFUL' && simulatedPinDigits.length < 4) {
      setActionError('Enter any 4 simulated demo digits on the keypad to proceed.');
      return;
    }

    setIsSubmitting(true);
    setActionError(null);
    setStep('processing');

    try {
      await upiSimulatorApi.markPending(activePayment.id, sessionTokenParam);
      await new Promise((r) => window.setTimeout(r, 900));
      const result = await upiSimulatorApi.processPayment(
        activePayment.id,
        {
          outcome,
          simulated_pin_confirmed: simulatedPinDigits.length === 4,
          failure_reason: outcome === 'FAILED' ? 'Simulated UPI decline requested by user.' : null,
        },
        sessionTokenParam
      );
      setActivePayment(result);
      setStep('receipt');
      if (result.status === 'SUCCESSFUL') {
        window.dispatchEvent(
          new CustomEvent('fs:ledger-updated', { detail: { source: 'mobile_upi_simulator', payment: result } })
        );
        window.dispatchEvent(new Event('fs:notifications-changed'));
      }
      const ctx = await upiSimulatorApi.getContext(
        { sessionId: sessionIdParam },
        sessionTokenParam
      );
      setAccounts(ctx.accounts);
      setHistory(ctx.recent_payments);
      setSession(ctx.session);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Payment processing failed.');
      setStep('pin');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleStartAnother = () => {
    setActivePayment(null);
    setSimulatedPinDigits('');
    setAmount('');
    setDescription('');
    setActionError(null);
    setIdempotencyKey(`mob-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    setStep('entry');
  };

  return (
    <div className="min-h-screen bg-[#0B120E] text-[#F5F7F5] py-4 px-3 sm:py-8">
      <div className="max-w-md mx-auto bg-[#111916] border border-white/10 rounded-3xl shadow-2xl overflow-hidden">
        {/* Top FinSight Brand Bar */}
        <div className="px-5 py-4 bg-[#141F1A] border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center space-x-2.5">
            <FinSightLogoMark size={32} />
            <div>
              <div className="text-sm font-semibold tracking-tight text-white">
                FinSight UPI Simulator
              </div>
              <div className="text-[11px] text-[#A0AAA4]">
                {userDisplayName ? `Account Holder: ${userDisplayName}` : 'Mobile Demo Terminal'}
              </div>
            </div>
          </div>
          {hasTokenOrAuth && !loading && !loadError && (
            <button
              type="button"
              onClick={() => setStep(step === 'history' ? 'entry' : 'history')}
              className="px-2.5 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-[#E2E8E4] inline-flex items-center space-x-1"
            >
              <History className="w-3.5 h-3.5" />
              <span>{step === 'history' ? 'Pay' : 'History'}</span>
            </button>
          )}
        </div>

        {/* Mandatory Demo Disclaimer Banner */}
        <div className="px-4 py-2.5 bg-amber-500/15 border-b border-amber-400/25 flex items-center space-x-2 text-xs text-amber-200">
          <ShieldAlert className="w-4 h-4 text-amber-300 flex-shrink-0" />
          <span className="font-semibold">DEMO PAYMENT — No real money is transferred.</span>
        </div>

        <div className="p-5">
          {loading ? (
            <div className="py-16 text-center space-y-3 text-[#A0AAA4]">
              <Smartphone className="w-8 h-8 mx-auto animate-pulse text-[#8BEE42]" />
              <p className="text-xs">Connecting secure demo payment session...</p>
            </div>
          ) : !hasTokenOrAuth ? (
            <div className="py-10 text-center space-y-4">
              <Lock className="w-10 h-10 mx-auto text-[#8BEE42]" />
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-white">Authentication Required</h2>
                <p className="text-xs text-[#A0AAA4]">
                  Scan a QR code from FinSight AI desktop (&ldquo;Pay from Mobile (Demo)&rdquo;) or sign in to continue.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('login')}
                className="w-full py-3 rounded-xl bg-[#8BEE42] text-slate-950 font-semibold text-sm"
              >
                Sign In to FinSight AI
              </button>
            </div>
          ) : loadError ? (
            <div className="py-10 text-center space-y-4">
              <AlertCircle className="w-10 h-10 mx-auto text-red-400" />
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-white">Session Unavailable</h2>
                <p className="text-xs text-red-300">{loadError}</p>
              </div>
              <p className="text-[11px] text-[#A0AAA4]">
                Generate a fresh QR code from your FinSight AI desktop Banking page.
              </p>
            </div>
          ) : step === 'history' ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-white">Demo Payment History</h2>
                <button
                  type="button"
                  onClick={() => setStep('entry')}
                  className="text-xs text-[#8BEE42] hover:underline inline-flex items-center space-x-1"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>New Payment</span>
                </button>
              </div>

              {history.length === 0 ? (
                <div className="py-10 text-center text-xs text-[#A0AAA4]">
                  No simulated UPI payments recorded yet.
                </div>
              ) : (
                <div className="space-y-2.5 max-h-[65vh] overflow-y-auto pr-1">
                  {history.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActivePayment(item);
                        setStep('receipt');
                      }}
                      className="w-full text-left p-3.5 rounded-2xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-white truncate">
                          {item.merchant_payee}
                        </div>
                        <div className="text-[11px] text-[#A0AAA4] truncate">
                          {item.account_name || 'Account'} • {item.payment_reference}
                        </div>
                        <div className="text-[10px] text-[#68736C] mt-0.5">
                          {formatDate(item.created_at)} • {item.status}
                        </div>
                      </div>
                      <div className="text-right flex-shrink-0">
                        <div
                          className={`text-sm font-bold ${
                            item.direction === 'incoming' ? 'text-emerald-400' : 'text-white'
                          }`}
                        >
                          {item.direction === 'incoming' ? '+' : '-'}
                          {formatINR(item.amount)}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : step === 'entry' ? (
            <form onSubmit={handleReviewSubmit} className="space-y-4">
              {actionError && (
                <div className="p-3 rounded-xl bg-red-500/15 border border-red-400/30 text-xs text-red-200 flex items-center space-x-2">
                  <AlertCircle className="w-4 h-4 flex-shrink-0" />
                  <span>{actionError}</span>
                </div>
              )}

              {/* Direction Switch */}
              <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-white/[0.05] border border-white/10">
                <button
                  type="button"
                  onClick={() => setDirection('outgoing')}
                  className={`py-2 rounded-lg text-xs font-semibold flex items-center justify-center space-x-1.5 transition-colors ${
                    direction === 'outgoing'
                      ? 'bg-[#8BEE42] text-slate-950'
                      : 'text-[#A0AAA4] hover:text-white'
                  }`}
                >
                  <ArrowUpRight className="w-3.5 h-3.5" />
                  <span>Pay (Expense)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDirection('incoming')}
                  className={`py-2 rounded-lg text-xs font-semibold flex items-center justify-center space-x-1.5 transition-colors ${
                    direction === 'incoming'
                      ? 'bg-[#8BEE42] text-slate-950'
                      : 'text-[#A0AAA4] hover:text-white'
                  }`}
                >
                  <ArrowDownLeft className="w-3.5 h-3.5" />
                  <span>Receive (Income)</span>
                </button>
              </div>

              {/* Account Selector */}
              <div>
                <label className="block text-xs font-medium text-[#A0AAA4] mb-1.5">
                  {direction === 'outgoing' ? 'Pay From Account' : 'Credit To Account'}
                </label>
                {accounts.length === 0 ? (
                  <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10 text-xs text-amber-200">
                    No active INR accounts found. Add a bank account on FinSight AI desktop first.
                  </div>
                ) : (
                  <select
                    aria-label="Mobile Account Selector"
                    value={accountId}
                    onChange={(e) => setAccountId(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-[#18241F] border border-white/15 text-sm text-white"
                  >
                    {accounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name} ({acc.institution_name || acc.account_type}) — {formatINR(acc.current_balance)}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {/* Quick Demo Presets */}
              <div>
                <div className="text-[11px] text-[#68736C] mb-1.5">Quick Demo Presets</div>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_MERCHANTS.map((m) => (
                    <button
                      key={m.upi}
                      type="button"
                      onClick={() => {
                        setDirection(m.direction);
                        setMerchantPayee(m.name);
                        setSimulatedUpiId(m.upi);
                      }}
                      className="px-2.5 py-1 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[11px] text-[#E2E8E4]"
                    >
                      {m.name}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#A0AAA4] mb-1">
                  {direction === 'outgoing' ? 'Recipient / Merchant Name *' : 'Sender / Payer Name *'}
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Metro Mart Demo"
                  value={merchantPayee}
                  onChange={(e) => setMerchantPayee(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-[#18241F] border border-white/15 text-sm text-white placeholder-[#68736C]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#A0AAA4] mb-1">
                  Simulated UPI ID * <span className="text-[10px] text-amber-300">(Demo Only)</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. merchant@okhdfc"
                  value={simulatedUpiId}
                  onChange={(e) => setSimulatedUpiId(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-[#18241F] border border-white/15 text-sm text-white font-mono placeholder-[#68736C]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#A0AAA4] mb-1">
                  Amount (INR ₹) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="1"
                  required
                  placeholder="0.00"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="w-full px-3 py-3 rounded-xl bg-[#18241F] border border-white/15 text-xl font-bold text-white placeholder-[#68736C]"
                />
                <div className="flex gap-2 mt-2">
                  {['100', '250', '500', '1500'].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setAmount(preset)}
                      className="flex-1 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs text-[#E2E8E4]"
                    >
                      ₹{preset}
                    </button>
                  ))}
                </div>
              </div>

              {filteredCategories.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-[#A0AAA4] mb-1">
                    Category (Optional)
                  </label>
                  <select
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[#18241F] border border-white/15 text-xs text-white"
                  >
                    <option value="">Uncategorized</option>
                    {filteredCategories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#A0AAA4] mb-1">
                  Note / Description (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. Groceries, Dinner, Demo Test"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#18241F] border border-white/15 text-xs text-white placeholder-[#68736C]"
                />
              </div>

              <button
                type="submit"
                disabled={accounts.length === 0}
                className="w-full py-3.5 rounded-xl bg-[#8BEE42] hover:bg-[#7ce035] text-slate-950 font-bold text-sm disabled:opacity-50"
              >
                Review Demo Payment
              </button>
            </form>
          ) : step === 'review' ? (
            <div className="space-y-4">
              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={() => setStep('entry')}
                  className="p-1.5 rounded-lg bg-white/[0.06] text-[#A0AAA4] hover:text-white"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <h2 className="text-base font-semibold text-white">Review Demo Payment</h2>
              </div>

              {actionError && (
                <div className="p-3 rounded-xl bg-red-500/15 border border-red-400/30 text-xs text-red-200">
                  {actionError}
                </div>
              )}

              <div className="p-5 rounded-2xl bg-[#18241F] border border-white/10 text-center space-y-1">
                <div className="text-xs uppercase tracking-wider text-[#A0AAA4]">
                  {direction === 'outgoing' ? 'Paying (Simulated Expense)' : 'Receiving (Simulated Income)'}
                </div>
                <div className="text-3xl font-bold text-[#8BEE42]">{formatINR(amount)}</div>
                <div className="text-sm font-medium text-white pt-1">{merchantPayee}</div>
                <div className="text-xs font-mono text-[#A0AAA4]">{simulatedUpiId}</div>
              </div>

              <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-[#A0AAA4]">Account</span>
                  <span className="font-semibold text-white flex items-center space-x-1">
                    {selectedAccount?.account_type === 'credit_card' ? (
                      <CreditCard className="w-3.5 h-3.5" />
                    ) : (
                      <Wallet className="w-3.5 h-3.5" />
                    )}
                    <span>{selectedAccount?.name}</span>
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#A0AAA4]">Current Balance</span>
                  <span className="font-medium text-white">
                    {formatINR(selectedAccount?.current_balance || '0')}
                  </span>
                </div>
                {description && (
                  <div className="flex justify-between">
                    <span className="text-[#A0AAA4]">Note</span>
                    <span className="text-white">{description}</span>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setStep('entry')}
                  className="py-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-sm font-medium text-white"
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={handleConfirmToPin}
                  disabled={isSubmitting}
                  className="py-3 rounded-xl bg-[#8BEE42] hover:bg-[#7ce035] text-slate-950 font-bold text-sm disabled:opacity-50"
                >
                  {isSubmitting ? 'Initiating...' : 'Proceed to PIN'}
                </button>
              </div>
            </div>
          ) : step === 'pin' ? (
            <div className="space-y-4">
              <div className="text-center space-y-1">
                <div className="text-xs uppercase tracking-wider text-[#A0AAA4]">
                  Simulated UPI Authorization
                </div>
                <div className="text-2xl font-bold text-white">{formatINR(activePayment?.amount || amount)}</div>
                <div className="text-xs text-[#A0AAA4]">
                  {activePayment?.merchant_payee} • {activePayment?.simulated_upi_id}
                </div>
              </div>

              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-400/25 text-[11px] text-amber-200 text-center">
                Enter any <strong>4 demo digits</strong> (local UI only — never stored or sent to the server).
              </div>

              {actionError && (
                <div className="p-2.5 rounded-xl bg-red-500/15 border border-red-400/30 text-xs text-red-200 text-center">
                  {actionError}
                </div>
              )}

              {/* Masked 4-dot PIN indicator */}
              <div className="flex justify-center space-x-3 py-2">
                {[0, 1, 2, 3].map((idx) => (
                  <div
                    key={idx}
                    className={`w-4 h-4 rounded-full border ${
                      idx < simulatedPinDigits.length
                        ? 'bg-[#8BEE42] border-[#8BEE42]'
                        : 'border-white/30 bg-transparent'
                    }`}
                  />
                ))}
              </div>

              {/* Simulated Keypad */}
              <div className="grid grid-cols-3 gap-2">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => handlePinKey(d)}
                    className="py-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-base font-semibold text-white"
                  >
                    {d}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={handleCancelCreatedPayment}
                  disabled={isSubmitting}
                  className="py-3 rounded-xl bg-red-500/15 hover:bg-red-500/25 text-xs font-semibold text-red-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => handlePinKey('0')}
                  className="py-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-base font-semibold text-white"
                >
                  0
                </button>
                <button
                  type="button"
                  onClick={() => setSimulatedPinDigits((p) => p.slice(0, -1))}
                  aria-label="Backspace PIN digit"
                  className="py-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-white"
                >
                  <Delete className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  onClick={() => handleProcessOutcome('SUCCESSFUL')}
                  disabled={isSubmitting || simulatedPinDigits.length < 4}
                  className="w-full py-3.5 rounded-xl bg-[#8BEE42] hover:bg-[#7ce035] text-slate-950 font-bold text-sm disabled:opacity-40"
                >
                  Confirm Demo Payment
                </button>
                <button
                  type="button"
                  onClick={() => handleProcessOutcome('FAILED')}
                  disabled={isSubmitting}
                  className="w-full py-2.5 rounded-xl bg-white/[0.05] hover:bg-red-500/20 border border-white/10 text-xs font-medium text-red-200"
                >
                  Simulate Failed / Declined Payment
                </button>
              </div>
            </div>
          ) : step === 'processing' ? (
            <div className="py-16 text-center space-y-4">
              <div className="w-16 h-16 rounded-full border-4 border-[#8BEE42]/30 border-t-[#8BEE42] animate-spin mx-auto" />
              <div>
                <h2 className="text-base font-semibold text-white">Processing Demo UPI Payment...</h2>
                <p className="text-xs text-[#A0AAA4] mt-1">
                  Posting to FinSight AI PostgreSQL ledger if approved
                </p>
              </div>
            </div>
          ) : (
            /* Receipt Step */
            <div className="space-y-4">
              <div className="text-center py-3 space-y-2">
                {activePayment?.status === 'SUCCESSFUL' ? (
                  <CheckCircle2 className="w-14 h-14 text-[#8BEE42] mx-auto" />
                ) : activePayment?.status === 'CANCELLED' ? (
                  <AlertCircle className="w-14 h-14 text-amber-300 mx-auto" />
                ) : (
                  <XCircle className="w-14 h-14 text-red-400 mx-auto" />
                )}

                <div className="text-xs font-bold uppercase tracking-wider text-[#A0AAA4]">
                  Demo Payment {activePayment?.status}
                </div>
                <div className="text-3xl font-bold text-white">
                  {formatINR(activePayment?.amount || '0')}
                </div>
                <div className="text-sm text-[#E2E8E4]">
                  {activePayment?.direction === 'outgoing' ? 'Paid to' : 'Received from'}{' '}
                  <strong>{activePayment?.merchant_payee}</strong>
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-[#18241F] border border-white/10 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-[#A0AAA4]">Demo Reference</span>
                  <span className="font-mono text-white">{activePayment?.payment_reference}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#A0AAA4]">Account</span>
                  <span className="text-white">{activePayment?.account_name || selectedAccount?.name}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#A0AAA4]">Simulated UPI ID</span>
                  <span className="font-mono text-white">{activePayment?.simulated_upi_id}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#A0AAA4]">Ledger Posting</span>
                  <span className="text-white font-mono">
                    {activePayment?.transaction_id ? activePayment.transaction_id.slice(0, 12) + '…' : 'None (No ledger entry)'}
                  </span>
                </div>
                {activePayment?.failure_reason && (
                  <div className="pt-2 border-t border-white/10 text-red-300 text-[11px]">
                    {activePayment.failure_reason}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setStep('history')}
                  className="py-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-semibold text-white"
                >
                  Payment History
                </button>
                {(!session?.single_use || isAuthenticated) ? (
                  <button
                    type="button"
                    onClick={handleStartAnother}
                    className="py-3 rounded-xl bg-[#8BEE42] hover:bg-[#7ce035] text-slate-950 text-xs font-bold"
                  >
                    New Demo Payment
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void loadContext()}
                    className="py-3 rounded-xl bg-white/[0.06] text-xs font-semibold text-[#A0AAA4]"
                  >
                    Session Completed
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
