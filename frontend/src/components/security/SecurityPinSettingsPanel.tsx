import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Lock,
  LogOut,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Timer,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { authApi } from '../../services/authApi';
import { UserSession } from '../../types/auth';
import { PinLength } from '../../types/pin';
import { PinRecoveryModal } from './PinRecoveryModal';
import { SecurityPinCard } from './SecurityPinCard';

interface SecurityPinSettingsPanelProps {
  sessions: UserSession[];
  onSessionsChanged?: () => Promise<void> | void;
  onStatusMessage?: (msg: { type: 'success' | 'error'; text: string }) => void;
}

const AUTO_LOCK_OPTIONS: { value: number; label: string }[] = [
  { value: 0, label: 'Immediately' },
  { value: 60, label: 'After 1 minute' },
  { value: 300, label: 'After 5 minutes (Default)' },
  { value: 900, label: 'After 15 minutes' },
  { value: 1800, label: 'After 30 minutes' },
];

export const SecurityPinSettingsPanel: React.FC<SecurityPinSettingsPanelProps> = ({
  sessions,
  onSessionsChanged,
  onStatusMessage,
}) => {
  const {
    user,
    pinStatus,
    refreshPinStatus,
    refreshUser,
    setupPin,
    lockApp,
  } = useAuth();

  const [pinModal, setPinModal] = useState<'none' | 'setup' | 'change_verify' | 'change_new' | 'disable'>('none');
  const [verifiedCurrentPin, setVerifiedCurrentPin] = useState<string>('');
  const [forgotOpen, setForgotOpen] = useState(false);

  const [disablePassword, setDisablePassword] = useState('');
  const [disableConfirmChecked, setDisableConfirmChecked] = useState(false);
  const [disableBusy, setDisableBusy] = useState(false);
  const [disableError, setDisableError] = useState<string | null>(null);

  const [savingSettings, setSavingSettings] = useState(false);
  const [revokingOthers, setRevokingOthers] = useState(false);
  const [localBanner, setLocalBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const pinEnabled = Boolean(pinStatus?.pin_enabled ?? user?.pin_enabled);
  const pinLength: PinLength = (pinStatus?.pin_length ?? user?.pin_length) === 4 ? 4 : 6;
  const pinUpdatedAt = pinStatus?.pin_updated_at ?? user?.pin_updated_at ?? null;
  const autoLockSeconds = pinStatus?.pin_auto_lock_seconds ?? user?.pin_auto_lock_seconds ?? 300;
  const requireSensitive = Boolean(
    pinStatus?.pin_require_for_sensitive_actions ?? user?.pin_require_for_sensitive_actions
  );

  const reportMessage = (msg: { type: 'success' | 'error'; text: string }) => {
    setLocalBanner(msg);
    onStatusMessage?.(msg);
  };

  const handleUpdateAutoLock = async (seconds: number) => {
    setSavingSettings(true);
    setLocalBanner(null);
    try {
      await authApi.updatePinSecuritySettings({ pin_auto_lock_seconds: seconds });
      await refreshPinStatus?.();
      await refreshUser?.();
      reportMessage({ type: 'success', text: 'Automatic application lock timeout updated.' });
    } catch (err: unknown) {
      reportMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update auto-lock timeout.',
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleToggleSensitiveProtection = async (enabled: boolean) => {
    setSavingSettings(true);
    setLocalBanner(null);
    try {
      await authApi.updatePinSecuritySettings({ pin_require_for_sensitive_actions: enabled });
      await refreshPinStatus?.();
      await refreshUser?.();
      reportMessage({
        type: 'success',
        text: enabled
          ? 'PIN verification is now required before sensitive operations.'
          : 'Sensitive-action extra PIN prompt disabled.',
      });
    } catch (err: unknown) {
      reportMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update sensitive-action protection.',
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleDisablePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!disablePassword) {
      setDisableError('Enter your account password to disable Security PIN.');
      return;
    }
    if (!disableConfirmChecked) {
      setDisableError('Please confirm that you want to disable your Security PIN.');
      return;
    }
    setDisableBusy(true);
    setDisableError(null);
    try {
      await authApi.disablePin(disablePassword);
      setDisablePassword('');
      setDisableConfirmChecked(false);
      setPinModal('none');
      await refreshPinStatus?.();
      await refreshUser?.();
      reportMessage({
        type: 'success',
        text: 'Security PIN has been disabled. You can re-enable it anytime.',
      });
    } catch (err: unknown) {
      setDisableError(
        err instanceof Error ? err.message : 'Unable to disable Security PIN. Check your password.'
      );
    } finally {
      setDisableBusy(false);
    }
  };

  const handleSignOutOthers = async () => {
    setRevokingOthers(true);
    setLocalBanner(null);
    try {
      const res = await authApi.logoutOthers();
      await onSessionsChanged?.();
      reportMessage({ type: 'success', text: res.message });
    } catch (err: unknown) {
      reportMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to sign out other sessions.',
      });
    } finally {
      setRevokingOthers(false);
    }
  };

  const otherSessionsCount = sessions.filter((s) => !s.is_current).length;

  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-6 space-y-6">
      <div className="border-b border-slate-100 pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center space-x-2.5">
          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Security &amp; Privacy</h3>
            <p className="text-xs text-slate-500">
              Server-enforced Argon2id Security PIN, inactivity locking, trusted sessions, and sensitive action verification.
            </p>
          </div>
        </div>
        {pinEnabled && (
          <button
            type="button"
            onClick={() => void lockApp?.()}
            className="inline-flex items-center space-x-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-900 hover:bg-slate-800 text-white self-start sm:self-center"
          >
            <Lock className="w-3.5 h-3.5 text-emerald-400" />
            <span>Lock Now</span>
          </button>
        )}
      </div>

      {localBanner && (
        <div
          role="status"
          className={`p-3 rounded-xl border text-xs flex items-center space-x-2 ${
            localBanner.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : 'bg-rose-50 text-rose-800 border-rose-200'
          }`}
        >
          {localBanner.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          )}
          <span>{localBanner.text}</span>
        </div>
      )}

      {/* 1. Security PIN Overview & Actions */}
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70">
            <div className="text-[11px] text-slate-500">Security PIN</div>
            <div className={`font-semibold mt-0.5 ${pinEnabled ? 'text-emerald-700' : 'text-amber-700'}`}>
              {pinEnabled ? 'Enabled' : 'Not configured'}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70">
            <div className="text-[11px] text-slate-500">PIN Type</div>
            <div className="font-semibold text-slate-900 mt-0.5">
              {pinEnabled ? `${pinLength}-digit PIN` : 'Not set (6-digit default)'}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70">
            <div className="text-[11px] text-slate-500">Last Updated</div>
            <div className="font-semibold text-slate-900 mt-0.5">
              {pinUpdatedAt ? new Date(pinUpdatedAt).toLocaleString('en-IN') : 'Never'}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {!pinEnabled ? (
            <button
              type="button"
              onClick={() => setPinModal('setup')}
              className="inline-flex items-center space-x-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              <Shield className="w-3.5 h-3.5" />
              <span>Enable Security PIN</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  setVerifiedCurrentPin('');
                  setPinModal('change_verify');
                }}
                className="inline-flex items-center space-x-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-900 hover:bg-slate-800 text-white"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Change PIN</span>
              </button>
              <button
                type="button"
                onClick={() => setForgotOpen(true)}
                className="inline-flex items-center space-x-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 text-slate-700 bg-white hover:bg-slate-50"
              >
                <span>Reset PIN / Forgot PIN</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setDisableError(null);
                  setDisablePassword('');
                  setDisableConfirmChecked(false);
                  setPinModal('disable');
                }}
                className="inline-flex items-center space-x-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-rose-200 text-rose-700 bg-rose-50 hover:bg-rose-100"
              >
                <span>Disable PIN</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* 2. Automatic Application Lock & 5. Sensitive Action Protection */}
      <div className="pt-4 border-t border-slate-100 grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-4 rounded-xl border border-slate-200/80 space-y-2">
          <label
            htmlFor="auto-lock-timeout"
            className="flex items-center space-x-1.5 text-xs font-semibold text-slate-900"
          >
            <Timer className="w-3.5 h-3.5 text-emerald-600" />
            <span>Automatic Application Lock</span>
          </label>
          <p className="text-[11px] text-slate-500">
            Locks your workspace automatically after inactivity while keeping your browser session valid.
          </p>
          <select
            id="auto-lock-timeout"
            value={autoLockSeconds}
            disabled={savingSettings}
            onChange={(e) => void handleUpdateAutoLock(Number(e.target.value))}
            className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-900"
          >
            {AUTO_LOCK_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <label className="p-4 rounded-xl border border-slate-200/80 flex items-start justify-between gap-3 cursor-pointer">
          <div className="space-y-1">
            <div className="flex items-center space-x-1.5 text-xs font-semibold text-slate-900">
              <ShieldAlert className="w-3.5 h-3.5 text-emerald-600" />
              <span>Sensitive Action Protection</span>
            </div>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              Require Security PIN verification before changing bank account details, exporting CSV records, or modifying security settings.
            </p>
          </div>
          <input
            type="checkbox"
            checked={requireSensitive}
            disabled={savingSettings || !pinEnabled}
            onChange={(e) => void handleToggleSensitiveProtection(e.target.checked)}
            aria-label="Require PIN before sensitive actions"
            className="mt-1 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 disabled:opacity-40"
          />
        </label>
      </div>

      {/* 4. Trusted Browser & Session Security */}
      <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
        <div className="space-y-1">
          <div className="font-semibold text-slate-900">Trusted Browser &amp; Session Security</div>
          <div className="text-[11px] text-slate-500">
            Current HttpOnly session active •{' '}
            {pinStatus?.last_activity_at
              ? `Last verified activity: ${new Date(pinStatus.last_activity_at).toLocaleString('en-IN')}`
              : 'Session validated with server'}
            {sessions.length > 0 ? ` • ${sessions.length} active session(s)` : ''}
          </div>
        </div>
        <button
          type="button"
          disabled={revokingOthers || otherSessionsCount === 0}
          onClick={() => void handleSignOutOthers()}
          className="inline-flex items-center space-x-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 text-slate-700 bg-white hover:bg-slate-50 disabled:opacity-50 self-start sm:self-center"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>
            {revokingOthers
              ? 'Signing Out Others...'
              : `Sign Out Other Sessions (${otherSessionsCount})`}
          </span>
        </button>
      </div>

      {/* Modals for Setup / Change / Disable / Forgot PIN */}
      {pinModal === 'setup' && (
        <div className="fixed inset-0 z-[100]" role="dialog" aria-modal="true" aria-label="Enable Security PIN">
          <SecurityPinCard
            flow="setup"
            username={user?.full_name || 'User'}
            initialLength={6}
            allowLengthSwitch
            isOverlay
            doneButtonLabel="Done"
            onSavePin={async (pin, len) => {
              await setupPin?.(pin, pin, len);
            }}
            onCancel={() => setPinModal('none')}
            onComplete={() => {
              setPinModal('none');
              reportMessage({ type: 'success', text: 'Security PIN enabled successfully.' });
            }}
          />
        </div>
      )}

      {pinModal === 'change_verify' && (
        <div className="fixed inset-0 z-[100]" role="dialog" aria-modal="true" aria-label="Verify Current Security PIN">
          <SecurityPinCard
            flow="reauth"
            username={user?.full_name || 'User'}
            initialLength={pinLength}
            isOverlay
            customHeading="Verify Current PIN"
            customSubtitle={`Enter your current ${pinLength}-digit Security PIN before creating a new one.`}
            onVerifyPin={async (enteredPin) => {
              const res = await authApi.verifyPin(enteredPin);
              if (res.ok) {
                setVerifiedCurrentPin(enteredPin);
              }
              return res;
            }}
            onCancel={() => {
              setVerifiedCurrentPin('');
              setPinModal('none');
            }}
            onComplete={() => setPinModal('change_new')}
          />
        </div>
      )}

      {pinModal === 'change_new' && verifiedCurrentPin && (
        <div className="fixed inset-0 z-[100]" role="dialog" aria-modal="true" aria-label="Create New Security PIN">
          <SecurityPinCard
            flow="setup"
            username={user?.full_name || 'User'}
            initialLength={pinLength}
            allowLengthSwitch
            isOverlay
            customHeading="Enter New Security PIN"
            customSubtitle="Choose your new 4- or 6-digit Security PIN."
            confirmStepHeading="Confirm New PIN"
            confirmStepSubtitle="Re-enter your new PIN to confirm the change."
            doneButtonLabel="Save & Return to Settings"
            onSavePin={async (newPin, newLen) => {
              await authApi.changePin(verifiedCurrentPin, newPin, newPin, newLen);
              setVerifiedCurrentPin('');
              await refreshPinStatus?.();
              await refreshUser?.();
            }}
            onCancel={() => {
              setVerifiedCurrentPin('');
              setPinModal('none');
            }}
            onComplete={() => {
              setPinModal('none');
              reportMessage({ type: 'success', text: 'Security PIN updated successfully.' });
            }}
          />
        </div>
      )}

      {pinModal === 'disable' && (
        <div
          className="fixed inset-0 z-[100] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="disable-pin-title"
        >
          <form
            onSubmit={(e) => void handleDisablePin(e)}
            className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-6 space-y-4 shadow-xl"
          >
            <div>
              <h3 id="disable-pin-title" className="text-base font-bold text-slate-900">
                Disable Security PIN?
              </h3>
              <p className="text-xs text-slate-600 mt-1">
                Re-enter your account password to confirm disabling your Security PIN and inactivity lock.
              </p>
            </div>

            {disableError && (
              <div
                role="alert"
                className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs"
              >
                {disableError}
              </div>
            )}

            <div>
              <label htmlFor="disable-pin-pwd" className="block text-xs font-medium text-slate-700 mb-1">
                Account Password
              </label>
              <input
                id="disable-pin-pwd"
                type="password"
                required
                value={disablePassword}
                onChange={(e) => setDisablePassword(e.target.value)}
                placeholder="Enter your account password"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg text-slate-900"
              />
            </div>

            <label className="flex items-start space-x-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={disableConfirmChecked}
                onChange={(e) => setDisableConfirmChecked(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-rose-600 focus:ring-rose-500"
              />
              <span>I confirm disabling my Security PIN and sensitive-action PIN protection.</span>
            </label>

            <div className="flex justify-end space-x-2 pt-2">
              <button
                type="button"
                onClick={() => setPinModal('none')}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={disableBusy}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-rose-600 rounded-lg hover:bg-rose-700 disabled:opacity-50"
              >
                {disableBusy ? 'Disabling...' : 'Confirm Disable PIN'}
              </button>
            </div>
          </form>
        </div>
      )}

      <PinRecoveryModal
        isOpen={forgotOpen}
        userEmail={user?.email}
        initialPinLength={pinLength}
        onClose={() => setForgotOpen(false)}
        onRecovered={async () => {
          setForgotOpen(false);
          await refreshPinStatus?.();
          await refreshUser?.();
          reportMessage({ type: 'success', text: 'Security PIN reset successfully.' });
        }}
      />
    </div>
  );
};
