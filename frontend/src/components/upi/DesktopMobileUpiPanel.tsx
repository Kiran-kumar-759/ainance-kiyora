import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  History,
  Loader2,
  QrCode,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  Wifi,
  XCircle,
} from 'lucide-react';
import { formatDate, formatINR } from '../../lib/formatters';
import { upiSimulatorApi } from '../../services/upiSimulatorApi';
import { TransactionNavigationFilters } from '../../types/analytics';
import {
  DemoPayment,
  DemoPaymentSession,
  EligibleUpiAccount,
} from '../../types/upiSimulator';

interface DesktopMobileUpiPanelProps {
  onNavigate: (view: string, txFilters?: TransactionNavigationFilters) => void;
}

function formatCountdown(expiresAtIso: string, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((new Date(expiresAtIso).getTime() - nowMs) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function statusPillClasses(status: string): string {
  switch (status) {
    case 'SUCCESSFUL':
    case 'connected':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'PENDING':
    case 'active':
      return 'bg-amber-50 text-amber-700 border-amber-200';
    case 'FAILED':
    case 'revoked':
    case 'expired':
      return 'bg-red-50 text-red-700 border-red-200';
    case 'CANCELLED':
      return 'bg-gray-100 text-gray-600 border-gray-200';
    default:
      return 'bg-blue-50 text-blue-700 border-blue-200';
  }
}

export const DesktopMobileUpiPanel: React.FC<DesktopMobileUpiPanelProps> = ({ onNavigate }) => {
  const [accounts, setAccounts] = useState<EligibleUpiAccount[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [session, setSession] = useState<DemoPaymentSession | null>(null);
  const [recentPayments, setRecentPayments] = useState<DemoPayment[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [isRevoking, setIsRevoking] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean>(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const notifiedSuccessIdsRef = useRef<Set<string>>(new Set());

  const loadInitialData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const ctx = await upiSimulatorApi.getContext();
      setAccounts(ctx.accounts);
      setRecentPayments(ctx.recent_payments);
      if (ctx.accounts.length > 0 && !selectedAccountId) {
        setSelectedAccountId(ctx.accounts[0].id);
      }
      ctx.recent_payments.forEach((p) => {
        if (p.status === 'SUCCESSFUL') {
          notifiedSuccessIdsRef.current.add(p.id);
        }
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load mobile UPI simulator.');
    } finally {
      setIsLoading(false);
    }
  }, [selectedAccountId]);

  useEffect(() => {
    void loadInitialData();
  }, [loadInitialData]);

  // Countdown tick when a session is displayed
  useEffect(() => {
    if (!session) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [session]);

  const handleSessionSnapshot = useCallback(
    async (updated: DemoPaymentSession) => {
      // Preserve raw mobile_access_url / session_token generated at creation if server omits raw token on GET
      setSession((prev) => {
        if (!prev || prev.id !== updated.id) return updated;
        return {
          ...updated,
          mobile_access_url: prev.session_token ? prev.mobile_access_url : updated.mobile_access_url,
          qr_svg: prev.session_token ? prev.qr_svg : updated.qr_svg,
          session_token: prev.session_token,
        };
      });

      const latest = updated.latest_payment;
      if (latest && latest.status === 'SUCCESSFUL' && !notifiedSuccessIdsRef.current.has(latest.id)) {
        notifiedSuccessIdsRef.current.add(latest.id);
        try {
          const ctx = await upiSimulatorApi.getContext();
          setAccounts(ctx.accounts);
          setRecentPayments(ctx.recent_payments);
        } catch {
          // Ignore secondary refresh failures
        }
        window.dispatchEvent(
          new CustomEvent('fs:ledger-updated', { detail: { source: 'mobile_upi_simulator', payment: latest } })
        );
        window.dispatchEvent(new Event('fs:notifications-changed'));
      } else if (latest) {
        setRecentPayments((prev) => {
          const idx = prev.findIndex((item) => item.id === latest.id);
          if (idx === -1) return [latest, ...prev];
          const copy = [...prev];
          copy[idx] = latest;
          return copy;
        });
      }
    },
    []
  );

  // Real-time synchronization via Server-Sent Events + authenticated polling fallback
  useEffect(() => {
    if (!session || ['expired', 'revoked'].includes(session.status)) return;
    if (
      session.status === 'completed' &&
      session.latest_payment &&
      ['SUCCESSFUL', 'FAILED', 'CANCELLED'].includes(session.latest_payment.status)
    ) {
      return;
    }

    const unsubscribeSse = upiSimulatorApi.subscribeSessionEvents(session.id, (snap) => {
      void handleSessionSnapshot(snap);
    });

    const pollTimer = window.setInterval(async () => {
      try {
        const snap = await upiSimulatorApi.getSession(session.id);
        await handleSessionSnapshot(snap);
      } catch {
        // Silent fallback polling
      }
    }, 2500);

    return () => {
      unsubscribeSse();
      window.clearInterval(pollTimer);
    };
  }, [session?.id, session?.status, session?.latest_payment?.status, handleSessionSnapshot]);

  const handleGenerateQr = async () => {
    if (isGenerating) return;
    setIsGenerating(true);
    setError(null);
    setCopied(false);
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : undefined;
      const created = await upiSimulatorApi.createSession({
        selected_account_id: selectedAccountId || null,
        ttl_seconds: 600,
        single_use: true,
        frontend_origin: origin,
      });
      setSession(created);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to create mobile payment session.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleRevokeSession = async () => {
    if (!session || isRevoking) return;
    setIsRevoking(true);
    try {
      const revoked = await upiSimulatorApi.revokeSession(session.id);
      setSession(revoked);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to revoke session.');
    } finally {
      setIsRevoking(false);
    }
  };

  const handleCopyUrl = async () => {
    if (!session?.mobile_access_url) return;
    try {
      await navigator.clipboard.writeText(session.mobile_access_url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback ignored
    }
  };

  const selectedAccount = useMemo(
    () => accounts.find((a) => a.id === (session?.selected_account_id || selectedAccountId)) || null,
    [accounts, session?.selected_account_id, selectedAccountId]
  );

  const qrDataUri = useMemo(() => {
    if (!session?.qr_svg) return '';
    return `data:image/svg+xml;utf8,${encodeURIComponent(session.qr_svg)}`;
  }, [session?.qr_svg]);

  // Desktop "Open" link uses current browser origin (e.g. localhost:5173) so it works
  // even when the desktop has an outbound HTTP proxy configured for non-loopback IPs.
  const desktopPreviewUrl = useMemo(() => {
    if (!session?.mobile_access_url) return '';
    if (typeof window === 'undefined') return session.mobile_access_url;
    try {
      const parsed = new URL(session.mobile_access_url);
      return `${window.location.origin}${parsed.pathname}${parsed.search}`;
    } catch {
      return session.mobile_access_url;
    }
  }, [session?.mobile_access_url]);

  const latestPayment = session?.latest_payment || null;
  const countdown = session ? formatCountdown(session.expires_at, nowMs) : null;

  return (
    <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
      {/* Header Banner */}
      <div className="p-5 bg-gradient-to-r from-emerald-950 via-slate-900 to-emerald-950 text-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-start space-x-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center flex-shrink-0">
            <Smartphone className="w-5 h-5 text-emerald-300" />
          </div>
          <div>
            <div className="flex items-center space-x-2">
              <h2 className="text-base font-bold tracking-tight">Pay from Mobile (Demo)</h2>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-400/20 text-amber-200 border border-amber-300/30">
                Simulated UPI
              </span>
            </div>
            <p className="text-xs text-slate-300 mt-0.5">
              Scan the QR code from your phone over the network to simulate a mobile UPI payment synced straight into your ledger.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleGenerateQr}
          disabled={isGenerating || isLoading || accounts.length === 0}
          className="px-4 py-2 bg-[#8BEE42] hover:bg-[#7ce035] text-slate-950 font-semibold text-xs rounded-xl inline-flex items-center space-x-2 shadow-sm disabled:opacity-50 whitespace-nowrap"
        >
          {isGenerating ? <Loader2 className="w-4 h-4 animate-spin" /> : <QrCode className="w-4 h-4" />}
          <span>{session ? 'Generate New QR' : 'Generate Mobile QR'}</span>
        </button>
      </div>

      {/* Explicit Demo Notice */}
      <div className="px-5 py-2.5 bg-amber-50 border-b border-amber-200 flex items-center space-x-2 text-xs text-amber-900">
        <ShieldAlert className="w-4 h-4 text-amber-600 flex-shrink-0" />
        <span className="font-semibold">DEMO PAYMENT — No real money is transferred.</span>
        <span className="text-amber-700 hidden sm:inline">
          Real UPI PINs, bank credentials, and NPCI networks are never used.
        </span>
      </div>

      <div className="p-5 space-y-5">
        {error && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 flex items-center space-x-2">
            <AlertCircle className="w-4 h-4 text-red-500 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Account Selector + QR Display */}
        <div className="grid grid-cols-1 lg:grid-cols-[1.1fr_1fr] gap-5">
          {/* Left: Account & QR Session Controls */}
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                Default Account for Mobile Session
              </label>
              {accounts.length === 0 && !isLoading ? (
                <div className="p-3 rounded-xl border border-dashed border-gray-300 bg-gray-50 text-xs text-gray-600 flex items-center justify-between">
                  <span>Create or connect an active INR account first.</span>
                  <button
                    type="button"
                    onClick={() => onNavigate('accounts')}
                    className="text-blue-600 font-semibold hover:underline"
                  >
                    Add Account &rarr;
                  </button>
                </div>
              ) : (
                <select
                  aria-label="Select Demo Payment Account"
                  value={selectedAccountId}
                  onChange={(e) => setSelectedAccountId(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-gray-300 rounded-xl bg-white text-gray-800"
                >
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.name} ({acc.institution_name || acc.account_type}) — {formatINR(acc.current_balance)}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {session ? (
              <div className="p-4 rounded-xl border border-gray-200 bg-gray-50/70 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-2">
                    <Wifi className="w-4 h-4 text-emerald-600" />
                    <span className="text-xs font-semibold text-gray-800">Session Status</span>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase border ${statusPillClasses(
                      session.status
                    )}`}
                  >
                    {session.status === 'active'
                      ? 'Waiting for phone'
                      : session.status === 'connected'
                        ? 'Phone connected'
                        : session.status}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="p-2.5 rounded-lg bg-white border border-gray-200">
                    <div className="text-[11px] text-gray-500">Expires In</div>
                    <div className="font-mono font-bold text-gray-900 mt-0.5 flex items-center space-x-1">
                      <Clock className="w-3.5 h-3.5 text-gray-400" />
                      <span>{session.status === 'expired' ? '0:00' : countdown}</span>
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-white border border-gray-200">
                    <div className="text-[11px] text-gray-500">Selected Account</div>
                    <div className="font-semibold text-gray-900 mt-0.5 truncate">
                      {selectedAccount?.name || 'Any INR Account'}
                    </div>
                  </div>
                </div>

                {session.is_loopback_fallback && (
                  <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-800">
                    Detected loopback origin ({session.network_origin}). To scan from a physical phone over Wi-Fi, open FinSight AI using your machine&apos;s LAN IP or configure <code className="font-mono">FRONTEND_URL</code>.
                  </div>
                )}

                <div>
                  <div className="text-[11px] font-medium text-gray-500 mb-1">Mobile Access URL</div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={session.mobile_access_url}
                      className="flex-1 px-2.5 py-1.5 text-[11px] font-mono bg-white border border-gray-300 rounded-lg text-gray-700"
                    />
                    <button
                      type="button"
                      onClick={handleCopyUrl}
                      className="px-2.5 py-1.5 text-xs border border-gray-300 bg-white hover:bg-gray-100 rounded-lg inline-flex items-center space-x-1 text-gray-700"
                    >
                      {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copied ? 'Copied' : 'Copy'}</span>
                    </button>
                    <a
                      href={desktopPreviewUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1.5 text-xs bg-slate-900 text-white hover:bg-slate-800 rounded-lg inline-flex items-center space-x-1"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Open</span>
                    </a>
                  </div>
                </div>

                {['active', 'connected'].includes(session.status) && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleRevokeSession}
                      disabled={isRevoking}
                      className="text-xs text-red-600 hover:underline font-medium"
                    >
                      {isRevoking ? 'Revoking...' : 'Revoke Session'}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="p-5 rounded-xl border border-dashed border-gray-300 bg-gray-50 text-center space-y-2">
                <QrCode className="w-8 h-8 text-gray-400 mx-auto" />
                <p className="text-xs font-medium text-gray-700">
                  Click &ldquo;Generate Mobile QR&rdquo; to launch a short-lived, single-use mobile UPI demo session.
                </p>
              </div>
            )}

            {/* Live Payment Result Card */}
            {latestPayment && (
              <div
                className={`p-4 rounded-xl border text-xs space-y-2 ${
                  latestPayment.status === 'SUCCESSFUL'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : latestPayment.status === 'PENDING' || latestPayment.status === 'CREATED'
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : 'bg-red-50 border-red-200 text-red-900'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="font-bold flex items-center space-x-1.5">
                    {latestPayment.status === 'SUCCESSFUL' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    ) : latestPayment.status === 'PENDING' || latestPayment.status === 'CREATED' ? (
                      <RefreshCw className="w-4 h-4 animate-spin text-amber-600" />
                    ) : (
                      <XCircle className="w-4 h-4 text-red-600" />
                    )}
                    <span>
                      {latestPayment.status === 'SUCCESSFUL'
                        ? 'Payment Recorded in Ledger'
                        : `Payment ${latestPayment.status}`}
                    </span>
                  </div>
                  <span className="font-mono font-bold">{formatINR(latestPayment.amount)}</span>
                </div>

                <div className="text-[11px] opacity-90">
                  {latestPayment.direction === 'outgoing' ? 'Paid to' : 'Received from'}{' '}
                  <strong>{latestPayment.merchant_payee}</strong> ({latestPayment.simulated_upi_id})
                  {' • '}Ref: <span className="font-mono">{latestPayment.payment_reference}</span>
                </div>

                {latestPayment.failure_reason && (
                  <div className="text-[11px] font-medium">{latestPayment.failure_reason}</div>
                )}

                {latestPayment.status === 'SUCCESSFUL' && latestPayment.transaction_id && (
                  <div className="pt-2 flex flex-wrap gap-3">
                    <button
                      type="button"
                      onClick={() => onNavigate('transactions', { source: 'mobile_upi_simulator' })}
                      className="inline-flex items-center space-x-1 font-semibold text-emerald-800 hover:underline"
                    >
                      <span>View Transaction in Ledger</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('dashboard')}
                      className="inline-flex items-center space-x-1 font-semibold text-slate-800 hover:underline"
                    >
                      <span>Open Updated Dashboard</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right: Scannable QR Code */}
          <div className="flex flex-col items-center justify-center p-5 rounded-2xl border border-gray-200 bg-slate-50">
            {session && qrDataUri ? (
              <>
                <div className="p-3 bg-white rounded-2xl border border-gray-200 shadow-sm">
                  <img
                    src={qrDataUri}
                    alt="Scan QR to open Mobile UPI Demo Simulator"
                    className="w-52 h-52 object-contain"
                  />
                </div>
                <p className="text-xs font-semibold text-gray-800 mt-3 text-center">
                  Scan with your mobile camera
                </p>
                <p className="text-[11px] text-gray-500 mt-0.5 text-center">
                  Single-use QR session • Valid for 10 minutes
                </p>
              </>
            ) : (
              <div className="text-center py-8 space-y-2 text-gray-400">
                <QrCode className="w-16 h-16 mx-auto opacity-40" />
                <p className="text-xs text-gray-500">QR code will appear here</p>
              </div>
            )}
          </div>
        </div>

        {/* Recent Demo UPI Payments */}
        <div className="pt-3 border-t border-gray-100 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-gray-800 uppercase tracking-wider flex items-center space-x-1.5">
              <History className="w-3.5 h-3.5 text-gray-500" />
              <span>Recent Mobile UPI Demo Payments</span>
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('transactions', { source: 'mobile_upi_simulator' })}
              className="text-xs font-medium text-blue-600 hover:underline"
            >
              Ledger History &rarr;
            </button>
          </div>

          {recentPayments.length === 0 ? (
            <div className="p-4 rounded-xl bg-gray-50 text-xs text-gray-500 text-center">
              No simulated mobile UPI payments yet.
            </div>
          ) : (
            <div className="divide-y divide-gray-100 border border-gray-200 rounded-xl overflow-hidden">
              {recentPayments.slice(0, 5).map((p) => (
                <div
                  key={p.id}
                  className="p-3 bg-white flex items-center justify-between gap-3 text-xs"
                >
                  <div className="flex items-center space-x-2.5 min-w-0">
                    <div
                      className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${
                        p.direction === 'incoming'
                          ? 'bg-emerald-50 text-emerald-600'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {p.direction === 'incoming' ? (
                        <ArrowDownLeft className="w-4 h-4" />
                      ) : (
                        <ArrowUpRight className="w-4 h-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="font-semibold text-gray-900 truncate">{p.merchant_payee}</div>
                      <div className="text-[11px] text-gray-500 truncate">
                        {p.account_name || 'Account'} • {p.payment_reference} • {formatDate(p.created_at)}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center space-x-3 flex-shrink-0">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${statusPillClasses(
                        p.status
                      )}`}
                    >
                      {p.status}
                    </span>
                    <span className="font-bold text-gray-900">
                      {p.direction === 'incoming' ? '+' : '-'}
                      {formatINR(p.amount)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
