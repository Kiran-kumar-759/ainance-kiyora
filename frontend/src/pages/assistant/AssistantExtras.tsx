import React, { useEffect, useState } from 'react';
import type {
  ChatBillDraftAction,
  ChatDraftAction,
  ChatSubscriptionDraftAction,
  ChatTransactionDraftAction,
  EvidenceItem,
  VoiceExpenseDraft,
} from '../../types/assistant';
import type { TransactionNavigationFilters } from '../../types/analytics';
import type { FinancialAccount, FinancialCategory } from '../../types/finance';

export function VortexOrbSmall({ spinning = false, size = 36 }: { spinning?: boolean; size?: number }) {
  return (
    <div aria-hidden="true" style={{ position: 'relative', width: size, height: size, flex: 'none' }}>
      <div
        className={spinning ? 'ring-a' : undefined}
        style={{
          position: 'absolute',
          inset: 0,
          boxSizing: 'border-box',
          borderRadius: '50%',
          border: '3px solid transparent',
          borderTopColor: '#4fd146',
          borderRightColor: '#1f7a24',
          borderBottomColor: '#38b83a',
          borderLeftColor: '#0f4a14',
          boxShadow: size >= 36 ? '0 0 8px rgba(50,200,70,.35)' : '0 0 8px rgba(50,200,70,.3)',
        }}
      />
      <div
        style={{
          position: 'absolute',
          inset: '30%',
          borderRadius: '50%',
          background: 'radial-gradient(circle, #2b7a29 0%, #0c260b 60%, #010000 100%)',
        }}
      />
    </div>
  );
}

export function VortexOrbHero() {
  return (
    <div
      aria-hidden="true"
      style={{
        position: 'relative',
        width: 'clamp(60px, 8.5vh, 92px)',
        height: 'clamp(60px, 8.5vh, 92px)',
        flex: 'none',
        filter: 'drop-shadow(0 0 14px rgba(50,200,70,.3))',
      }}
    >
      <div
        className="ring-a"
        style={{
          position: 'absolute',
          inset: 0,
          boxSizing: 'border-box',
          borderRadius: '50%',
          border: '5px solid transparent',
          borderTopColor: '#4fd146',
          borderRightColor: '#1f7a24',
          borderBottomColor: '#38b83a',
          borderLeftColor: '#0f4a14',
          boxShadow: '0 0 20px rgba(50,200,70,.4), inset 0 0 12px rgba(50,200,70,.3)',
        }}
      />
      <div
        className="ring-b"
        style={{
          position: 'absolute',
          inset: '10%',
          boxSizing: 'border-box',
          borderRadius: '50%',
          border: '3px solid transparent',
          borderTopColor: '#1a5c12',
          borderLeftColor: '#3fbf3a',
          borderBottomColor: '#164415',
          opacity: 0.95,
        }}
      />
      <div
        style={{
          position: 'absolute',
          inset: '21%',
          boxSizing: 'border-box',
          borderRadius: '50%',
          border: '3px solid #247624',
          borderRightColor: '#0c260b',
          borderBottomColor: '#164415',
          opacity: 0.9,
        }}
      />
      <div
        style={{
          position: 'absolute',
          inset: '36%',
          borderRadius: '50%',
          background: 'radial-gradient(circle, #2b7a29 0%, #174e15 45%, #010000 100%)',
        }}
      />
    </div>
  );
}

export function EmilyAvatarSvg() {
  return (
    <svg width="50" height="50" viewBox="0 0 50 50" aria-hidden="true">
      <defs>
        <linearGradient id="avSkin" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#e3c2aa" />
          <stop offset="1" stopColor="#b58a72" />
        </linearGradient>
        <linearGradient id="avBg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#9c7a68" />
          <stop offset="1" stopColor="#6b4f42" />
        </linearGradient>
      </defs>
      <rect width="50" height="50" fill="url(#avBg)" />
      <path d="M6 50c2-11 10-15 19-15s17 4 19 15z" fill="#efe9e1" />
      <path d="M12 22c-3 10 1 20 4 24l9-4 9 4c3-4 7-14 4-24z" fill="#4a2c1f" />
      <ellipse cx="25" cy="23" rx="9.5" ry="11.5" fill="url(#avSkin)" />
      <path
        d="M14 24c-2-12 5-17 12-16 8 1 12 7 10 16-1-6-3-10-10-11-6 0-10 4-12 11z"
        fill="#4a2c1f"
      />
      <circle cx="21" cy="24" r="1.1" fill="#3a2418" />
      <circle cx="29" cy="24" r="1.1" fill="#3a2418" />
      <path d="M22 30c1.8 1.4 4.2 1.4 6 0" fill="none" stroke="#9a5d52" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

export function EvidenceSection({ items }: { items: EvidenceItem[] }) {
  if (!items.length) return null;
  const personal = items.filter((e) => e.origin !== 'external_web');
  const web = items.filter((e) => e.origin === 'external_web');

  const ChevronArrow = () => (
    <svg
      className="cb-src-arrow"
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m9 18 6-6-6-6" />
    </svg>
  );

  return (
    <div
      className="cb-sources-wrap"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
        marginTop: '2px',
        fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
      }}
    >
      {personal.length > 0 && (
        <details className="cb-src-details">
          <summary className="cb-src-summary">
            <ChevronArrow />
            <span className="cb-src-title">Personal Financial Records &amp; Documents</span>
            <span className="cb-src-count">· {personal.length}</span>
          </summary>
          <div className="cb-src-body">
            {personal.map((item) => (
              <div key={item.evidence_id} className="cb-src-item">
                <span className="cb-src-item-title">{item.title}</span>
                {item.summary && (
                  <span className="cb-src-item-summary"> — {item.summary}</span>
                )}
              </div>
            ))}
          </div>
        </details>
      )}

      {web.length > 0 && (
        <details className="cb-src-details cb-src-web">
          <summary className="cb-src-summary">
            <ChevronArrow />
            <span className="cb-src-title">External Web Research Sources</span>
            <span className="cb-src-count">· {web.length}</span>
          </summary>
          <div className="cb-src-body">
            {web.map((item) => (
              <div key={item.evidence_id} className="cb-src-item">
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  {item.url ? (
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="cb-src-link"
                    >
                      {item.title}
                    </a>
                  ) : (
                    <span className="cb-src-item-title">{item.title}</span>
                  )}
                  {item.domain && <span className="cb-src-domain">{item.domain}</span>}
                </div>
                {item.summary && <div className="cb-src-item-summary">{item.summary}</div>}
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

interface DraftActionCardProps {
  messageId: string;
  draftAction: ChatDraftAction;
  accounts?: FinancialAccount[];
  onConfirmAction: (messageId: string, payload: Record<string, unknown>) => Promise<void>;
  onNavigate: (view: string, filters?: TransactionNavigationFilters) => void;
}

export function DraftActionCard({
  messageId,
  draftAction,
  accounts = [],
  onConfirmAction,
  onNavigate,
}: DraftActionCardProps) {
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const rawInit = draftAction as Record<string, unknown>;
  const actionType = String(rawInit.action_type || '');
  const executionStatus = String(rawInit.execution_status || 'pending_confirmation');
  const executionMode = String(rawInit.execution_mode || 'confirmed');
  const executedLabel = String(rawInit.executed_label || '');

  const [accountId, setAccountId] = useState<string>(() =>
    rawInit.account_id ? String(rawInit.account_id) : ''
  );
  const [txDate, setTxDate] = useState<string>(() =>
    rawInit.transaction_date ? String(rawInit.transaction_date) : ''
  );
  const [dueDate, setDueDate] = useState<string>(() =>
    rawInit.due_date ? String(rawInit.due_date) : ''
  );
  const [amountInput, setAmountInput] = useState<string>(() => {
    const rawAmt =
      actionType === 'create_bill' || actionType === 'update_bill'
        ? rawInit.expected_amount
        : rawInit.amount;
    return rawAmt != null ? String(rawAmt) : '';
  });

  useEffect(() => {
    const r = draftAction as Record<string, unknown>;
    const at = String(r.action_type || '');
    setAccountId(r.account_id ? String(r.account_id) : '');
    setTxDate(r.transaction_date ? String(r.transaction_date) : '');
    setDueDate(r.due_date ? String(r.due_date) : '');
    const rawAmt = at === 'create_bill' || at === 'update_bill' ? r.expected_amount : r.amount;
    setAmountInput(rawAmt != null ? String(rawAmt) : '');
    setSubmitError(null);
  }, [draftAction]);

  const isExecuted = executionStatus === 'executed';
  const targetView =
    actionType.includes('bill')
      ? 'bills'
      : actionType.includes('subscription')
        ? 'subscriptions'
        : 'transactions';
  const navLabel =
    actionType.includes('bill')
      ? 'Open Bills →'
      : actionType.includes('subscription')
        ? 'Open Subscriptions →'
        : 'Open Transactions →';

  if (isExecuted) {
    return (
      <div
        style={{
          borderRadius: '14px',
          border: '1px solid #2b5420',
          background: '#0a1609',
          padding: '12px 14px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ fontSize: '13px', color: '#c4ed6b' }}>
          <span style={{ fontWeight: 600 }}>
            {executionMode === 'auto' ? 'Auto-Executed & Saved: ' : 'Saved: '}
          </span>
          <span>{executedLabel || 'Action saved cleanly.'}</span>
        </div>
        <button
          type="button"
          onClick={() => {
            if (targetView === 'transactions') {
              const raw = draftAction as Record<string, unknown>;
              const txDateVal = raw.transaction_date ? String(raw.transaction_date) : undefined;
              const accVal = raw.account_id ? String(raw.account_id) : undefined;
              onNavigate('transactions', {
                ...(txDateVal ? { startDate: txDateVal, endDate: txDateVal } : {}),
                ...(accVal ? { accountId: accVal } : {}),
                sortBy: 'created_desc',
              });
              return;
            }
            onNavigate(targetView);
          }}
          style={{
            height: '30px',
            padding: '0 12px',
            borderRadius: '999px',
            border: '1px solid #3f6a1f',
            background: '#14230f',
            color: '#b8e63f',
            fontSize: '12px',
            fontWeight: 500,
            cursor: 'pointer',
          }}
        >
          {navLabel}
        </button>
      </div>
    );
  }

  const handleConfirm = async () => {
    setSubmitting(true);
    setSubmitError(null);
    try {
      const raw = draftAction as Record<string, unknown>;
      if (actionType === 'create_bill') {
        const b = draftAction as ChatBillDraftAction;
        await onConfirmAction(messageId, {
          bill_name: b.bill_name,
          bill_category: b.bill_category,
          expected_amount: amountInput.trim() || (b.expected_amount != null ? String(b.expected_amount) : ''),
          due_date: dueDate || b.due_date,
          bill_type: b.bill_type,
          ...(raw.description != null ? { description: raw.description } : {}),
          ...(raw.reminder_enabled !== undefined ? { reminder_enabled: raw.reminder_enabled } : {}),
          ...(Array.isArray(raw.reminder_days_before)
            ? { reminder_days_before: raw.reminder_days_before }
            : {}),
        });
      } else if (actionType === 'update_bill') {
        await onConfirmAction(messageId, {
          target_id: raw.target_id,
          ...(dueDate ? { due_date: dueDate } : raw.due_date ? { due_date: raw.due_date } : {}),
          ...(amountInput.trim()
            ? { expected_amount: amountInput.trim() }
            : raw.expected_amount != null
              ? { expected_amount: String(raw.expected_amount) }
              : {}),
          ...(raw.description ? { description: raw.description } : {}),
          ...(raw.reminder_enabled !== undefined ? { reminder_enabled: raw.reminder_enabled } : {}),
          ...(Array.isArray(raw.reminder_days_before)
            ? { reminder_days_before: raw.reminder_days_before }
            : {}),
        });
      } else if (actionType === 'create_subscription') {
        const s = draftAction as ChatSubscriptionDraftAction;
        await onConfirmAction(messageId, {
          subscription_name: s.subscription_name,
          category: s.category,
          amount: amountInput.trim() || (s.amount != null ? String(s.amount) : ''),
          billing_frequency: s.billing_frequency,
          next_renewal_date: s.next_renewal_date,
          ...(raw.notes ? { notes: raw.notes } : {}),
          ...(raw.reminder_enabled !== undefined ? { reminder_enabled: raw.reminder_enabled } : {}),
          ...(Array.isArray(raw.reminder_days_before)
            ? { reminder_days_before: raw.reminder_days_before }
            : {}),
        });
      } else if (actionType === 'update_subscription') {
        await onConfirmAction(messageId, {
          target_id: raw.target_id,
          ...(raw.next_renewal_date ? { next_renewal_date: raw.next_renewal_date } : {}),
          ...(amountInput.trim()
            ? { amount: amountInput.trim() }
            : raw.amount != null
              ? { amount: String(raw.amount) }
              : {}),
          ...(raw.notes ? { notes: raw.notes } : {}),
          ...(raw.reminder_enabled !== undefined ? { reminder_enabled: raw.reminder_enabled } : {}),
          ...(Array.isArray(raw.reminder_days_before)
            ? { reminder_days_before: raw.reminder_days_before }
            : {}),
        });
      } else if (actionType === 'update_transaction') {
        await onConfirmAction(messageId, {
          target_id: raw.target_id,
          ...(txDate ? { transaction_date: txDate } : raw.transaction_date ? { transaction_date: raw.transaction_date } : {}),
          ...(amountInput.trim()
            ? { amount: amountInput.trim() }
            : raw.amount != null
              ? { amount: String(raw.amount) }
              : {}),
          ...(raw.notes ? { notes: raw.notes } : {}),
        });
      } else {
        const t = draftAction as ChatTransactionDraftAction;
        await onConfirmAction(messageId, {
          transaction_type: t.transaction_type,
          amount: amountInput.trim() || (t.amount != null ? String(t.amount) : ''),
          account_id: accountId || t.account_id,
          category_id: t.category_id,
          description: t.description,
          transaction_date: txDate || t.transaction_date,
          ...(raw.notes ? { notes: raw.notes } : {}),
        });
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Please complete the required fields first.');
    } finally {
      setSubmitting(false);
    }
  };

  const rawDraft = draftAction as Record<string, unknown>;
  const buttonText =
    actionType === 'create_bill'
      ? 'Confirm & Add Bill'
      : actionType === 'update_bill'
        ? 'Confirm & Update Bill'
        : actionType === 'create_subscription'
          ? 'Confirm & Add Subscription'
          : actionType === 'update_subscription'
            ? 'Confirm & Update Subscription'
            : actionType === 'update_transaction'
              ? 'Confirm & Update Transaction'
              : rawDraft.transaction_type === 'income'
                ? 'Confirm & Save Income'
                : 'Confirm & Save Expense';

  const parsedAmountValid = amountInput.trim() !== '' && Number(amountInput) > 0;
  const isTxMissingRequired =
    actionType === 'create_transaction' && (!accountId || !txDate || !parsedAmountValid);
  const isBillMissingRequired =
    actionType === 'create_bill' && (!dueDate || !parsedAmountValid);
  const isSubMissingRequired =
    actionType === 'create_subscription' && !parsedAmountValid;
  const hasMissingRequired =
    isTxMissingRequired || isBillMissingRequired || isSubMissingRequired;

  const activeAccounts = accounts.filter((a) => a.status !== 'archived');
  const selectedAccount = activeAccounts.find((a) => a.id === accountId) || accounts.find((a) => a.id === accountId);
  const accountLabel =
    selectedAccount?.name ||
    (rawDraft.account_name ? String(rawDraft.account_name) : '') ||
    'Select account';

  const summaryText =
    actionType === 'create_bill'
      ? `${(draftAction as ChatBillDraftAction).bill_name} • ₹${amountInput || '0'} • ${dueDate ? `Due ${dueDate}` : 'Due date needed'}`
      : actionType === 'update_bill'
        ? `Update ${String(rawDraft.bill_name || 'Bill')}${dueDate ? ` • Due ${dueDate}` : ''}${amountInput ? ` • ₹${amountInput}` : ''}`
        : actionType === 'create_subscription'
          ? `${(draftAction as ChatSubscriptionDraftAction).subscription_name} • ₹${amountInput || '0'} • Next ${(draftAction as ChatSubscriptionDraftAction).next_renewal_date}`
          : actionType === 'update_subscription'
            ? `Update ${String(rawDraft.subscription_name || 'Subscription')}${rawDraft.next_renewal_date ? ` • Next ${rawDraft.next_renewal_date}` : ''}${amountInput ? ` • ₹${amountInput}` : ''}`
            : actionType === 'update_transaction'
              ? `Update ${String(rawDraft.description || 'Transaction')}${rawDraft.notes ? ` • Note: ${String(rawDraft.notes)}` : ''}`
              : `${(draftAction as ChatTransactionDraftAction).description || 'Transaction'} • ₹${amountInput || '0'} • ${txDate || 'Date needed'} • ${accountLabel}`;

  const showTxEditor = actionType === 'create_transaction';
  const showBillEditor =
    actionType === 'create_bill' &&
    (!rawDraft.due_date || !rawDraft.expected_amount || (Array.isArray(rawDraft.missing_fields) && rawDraft.missing_fields.length > 0));

  return (
    <div
      style={{
        borderRadius: '14px',
        border: '1px solid #2b3a28',
        background: '#0a120d',
        padding: '12px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ fontSize: '13px', color: '#e5eee9' }}>{summaryText}</div>
        <button
          type="button"
          disabled={submitting || hasMissingRequired}
          onClick={() => void handleConfirm()}
          style={{
            height: '32px',
            padding: '0 14px',
            borderRadius: '999px',
            border: '1px solid #4d6b1c',
            background:
              hasMissingRequired
                ? '#1a241b'
                : 'linear-gradient(135deg,#c5ed4a 0%,#6dde48 48%,#2fcfa4 100%)',
            color: hasMissingRequired ? '#7f9684' : '#0b2a14',
            fontSize: '12.5px',
            fontWeight: 600,
            cursor: submitting ? 'wait' : hasMissingRequired ? 'not-allowed' : 'pointer',
          }}
        >
          {submitting ? 'Saving...' : buttonText}
        </button>
      </div>

      {(showTxEditor || showBillEditor) && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '8px',
            alignItems: 'center',
            paddingTop: '4px',
            borderTop: '1px solid rgba(43,58,40,0.65)',
          }}
        >
          {showTxEditor && (
            <>
              <select
                aria-label="Transaction account"
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                style={{
                  height: '30px',
                  borderRadius: '8px',
                  border: `1px solid ${!accountId ? '#a36b2c' : '#2b3a28'}`,
                  background: '#111b15',
                  color: '#e5eee9',
                  fontSize: '12px',
                  padding: '0 8px',
                }}
              >
                <option value="">Select account...</option>
                {activeAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              <input
                aria-label="Transaction date"
                type="date"
                value={txDate}
                onChange={(e) => setTxDate(e.target.value)}
                style={{
                  height: '30px',
                  borderRadius: '8px',
                  border: `1px solid ${!txDate ? '#a36b2c' : '#2b3a28'}`,
                  background: '#111b15',
                  color: '#e5eee9',
                  fontSize: '12px',
                  padding: '0 8px',
                }}
              />
            </>
          )}
          {showBillEditor && (
            <input
              aria-label="Bill due date"
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              style={{
                height: '30px',
                borderRadius: '8px',
                border: `1px solid ${!dueDate ? '#a36b2c' : '#2b3a28'}`,
                background: '#111b15',
                color: '#e5eee9',
                fontSize: '12px',
                padding: '0 8px',
              }}
            />
          )}
          <input
            aria-label="Draft amount"
            type="number"
            min="0.01"
            step="0.01"
            placeholder="Amount (₹)"
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
            style={{
              width: '110px',
              height: '30px',
              borderRadius: '8px',
              border: `1px solid ${!parsedAmountValid ? '#a36b2c' : '#2b3a28'}`,
              background: '#111b15',
              color: '#e5eee9',
              fontSize: '12px',
              padding: '0 8px',
            }}
          />
          {hasMissingRequired && (
            <span style={{ fontSize: '11.5px', color: '#f3c16c' }}>
              Fill highlighted fields above or reply in chat to confirm.
            </span>
          )}
        </div>
      )}

      {submitError && (
        <div style={{ fontSize: '12px', color: '#f28b82' }}>{submitError}</div>
      )}
    </div>
  );
}

interface VoiceExpenseModalProps {
  draft: VoiceExpenseDraft;
  accounts: FinancialAccount[];
  categories: FinancialCategory[];
  saving: boolean;
  onClose: () => void;
  onConfirm: (payload: {
    account_id: string;
    category_id?: string;
    transaction_type: 'expense' | 'income';
    amount: string;
    description: string;
    merchant_payee?: string;
    transaction_date: string;
  }) => Promise<void>;
}

export function VoiceExpenseModal({
  draft,
  accounts,
  categories,
  saving,
  onClose,
  onConfirm,
}: VoiceExpenseModalProps) {
  const [accountId, setAccountId] = useState(draft.account_id || accounts[0]?.id || '');
  const [categoryId, setCategoryId] = useState(draft.category_id || categories[0]?.id || '');
  const [txType, setTxType] = useState<'expense' | 'income'>(draft.transaction_type || 'expense');
  const [amount, setAmount] = useState(draft.amount != null ? String(draft.amount) : '');
  const [description, setDescription] = useState(draft.description || draft.transcript || '');
  const [merchant, setMerchant] = useState(draft.merchant_payee || '');
  const [txDate, setTxDate] = useState(draft.transaction_date || new Date().toISOString().slice(0, 10));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accountId || !amount) return;
    await onConfirm({
      account_id: accountId,
      category_id: categoryId || undefined,
      transaction_type: txType,
      amount,
      description,
      merchant_payee: merchant || undefined,
      transaction_date: txDate,
    });
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 50,
        background: 'rgba(0,0,0,0.72)',
        backdropFilter: 'blur(8px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
      }}
    >
      <div
        role="dialog"
        aria-label="Review Voice Expense Draft"
        style={{
          width: '100%',
          maxWidth: '460px',
          borderRadius: '24px',
          border: '1px solid #2b3a2e',
          background: '#08100c',
          padding: '22px',
          color: '#f8fcfb',
          boxShadow: '0 24px 60px rgba(0,0,0,0.75)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
          <h3 style={{ margin: 0, fontSize: '17px', fontWeight: 600 }}>Review Voice Expense Draft</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            style={{
              background: 'transparent',
              border: 0,
              color: '#8d9c94',
              cursor: 'pointer',
              fontSize: '18px',
            }}
          >
            ✕
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px', color: '#9fb0a7' }}>
              Type
              <select
                value={txType}
                onChange={(e) => setTxType(e.target.value as 'expense' | 'income')}
                style={{
                  background: '#0f1914',
                  border: '1px solid #1f2e25',
                  borderRadius: '10px',
                  padding: '8px 10px',
                  color: '#f8fcfb',
                }}
              >
                <option value="expense">Expense</option>
                <option value="income">Income</option>
              </select>
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px', color: '#9fb0a7' }}>
              Amount (INR)
              <input
                type="text"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
                style={{
                  background: '#0f1914',
                  border: '1px solid #1f2e25',
                  borderRadius: '10px',
                  padding: '8px 10px',
                  color: '#f8fcfb',
                }}
              />
            </label>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px', color: '#9fb0a7' }}>
              Account
              <select
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                required
                style={{
                  background: '#0f1914',
                  border: '1px solid #1f2e25',
                  borderRadius: '10px',
                  padding: '8px 10px',
                  color: '#f8fcfb',
                }}
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px', color: '#9fb0a7' }}>
              Category
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                style={{
                  background: '#0f1914',
                  border: '1px solid #1f2e25',
                  borderRadius: '10px',
                  padding: '8px 10px',
                  color: '#f8fcfb',
                }}
              >
                <option value="">Uncategorized</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px', color: '#9fb0a7' }}>
            Description
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              style={{
                background: '#0f1914',
                border: '1px solid #1f2e25',
                borderRadius: '10px',
                padding: '8px 10px',
                color: '#f8fcfb',
              }}
            />
          </label>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px', color: '#9fb0a7' }}>
              Merchant / Payee
              <input
                type="text"
                value={merchant}
                onChange={(e) => setMerchant(e.target.value)}
                style={{
                  background: '#0f1914',
                  border: '1px solid #1f2e25',
                  borderRadius: '10px',
                  padding: '8px 10px',
                  color: '#f8fcfb',
                }}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px', color: '#9fb0a7' }}>
              Date
              <input
                type="date"
                value={txDate}
                onChange={(e) => setTxDate(e.target.value)}
                style={{
                  background: '#0f1914',
                  border: '1px solid #1f2e25',
                  borderRadius: '10px',
                  padding: '8px 10px',
                  color: '#f8fcfb',
                }}
              />
            </label>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
            <button
              type="button"
              onClick={onClose}
              style={{
                height: '36px',
                padding: '0 16px',
                borderRadius: '999px',
                border: '1px solid #1f2924',
                background: '#0a110e',
                color: '#97a39d',
                cursor: 'pointer',
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !accountId || !amount}
              style={{
                height: '36px',
                padding: '0 18px',
                borderRadius: '999px',
                border: 0,
                background: 'linear-gradient(135deg,#c5ed4a 0%,#6dde48 48%,#2fcfa4 100%)',
                color: '#0b2a14',
                fontWeight: 600,
                cursor: saving ? 'wait' : 'pointer',
              }}
            >
              {saving ? 'Saving...' : 'Confirm & Save Expense'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
