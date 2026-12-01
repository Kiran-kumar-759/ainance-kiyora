import React, { useState } from 'react';
import { AlertCircle, KeyRound, Mail, ShieldCheck, X } from 'lucide-react';
import { authApi } from '../../services/authApi';
import { PinLength } from '../../types/pin';
import { SecurityPinCard } from './SecurityPinCard';

interface PinRecoveryModalProps {
  isOpen: boolean;
  userEmail?: string;
  initialPinLength?: PinLength;
  onClose: () => void;
  onRecovered: () => Promise<void> | void;
}

export const PinRecoveryModal: React.FC<PinRecoveryModalProps> = ({
  isOpen,
  userEmail,
  initialPinLength = 6,
  onClose,
  onRecovered,
}) => {
  const [step, setStep] = useState<'reauth' | 'set_pin'>('reauth');
  const [password, setPassword] = useState('');
  const [emailOtp, setEmailOtp] = useState('');
  const [showOtpField, setShowOtpField] = useState(false);
  const [otpNote, setOtpNote] = useState<string | null>(null);
  const [resetToken, setResetToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [otpBusy, setOtpBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleClose = () => {
    setPassword('');
    setEmailOtp('');
    setResetToken(null);
    setError(null);
    setOtpNote(null);
    setStep('reauth');
    onClose();
  };

  const handleRequestOtp = async () => {
    setOtpBusy(true);
    setError(null);
    setOtpNote(null);
    try {
      const res = await authApi.requestPinRecoveryOtp();
      setShowOtpField(true);
      setOtpNote(res.message);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to send recovery code.');
    } finally {
      setOtpBusy(false);
    }
  };

  const handleVerifyPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) {
      setError('Enter your account password to continue.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await authApi.verifyPasswordForPinReset(
        password,
        showOtpField && emailOtp.trim() ? emailOtp.trim() : undefined
      );
      setPassword('');
      setEmailOtp('');
      if (!res.reset_token) {
        setError('Recovery token was not issued. Please try again.');
        return;
      }
      setResetToken(res.reset_token);
      setStep('set_pin');
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Identity verification failed. Please check your password.'
      );
    } finally {
      setBusy(false);
    }
  };

  if (step === 'set_pin' && resetToken) {
    return (
      <div className="fixed inset-0 z-[100]" role="dialog" aria-modal="true" aria-label="Reset Security PIN">
        <SecurityPinCard
          flow="setup"
          initialLength={initialPinLength}
          allowLengthSwitch
          isOverlay
          customHeading="Create New Security PIN"
          customSubtitle="Choose a new 4- or 6-digit PIN to replace your forgotten PIN."
          confirmStepHeading="Confirm New PIN"
          confirmStepSubtitle="Re-enter your new PIN to complete recovery."
          doneButtonLabel="Unlock Workspace"
          onSavePin={async (pin, len) => {
            await authApi.confirmPinReset(resetToken, pin, pin, len);
          }}
          onCancel={handleClose}
          onComplete={async () => {
            setResetToken(null);
            setStep('reauth');
            await onRecovered();
          }}
        />
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pin-recovery-title"
    >
      <div className="w-full max-w-md rounded-2xl bg-[#0D1210] border border-white/[0.12] shadow-2xl p-6 space-y-5 text-[#F5F7F5]">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-gradient-to-br from-[#8BEE42] to-[#22C55E] text-[#06130a] grid place-items-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 id="pin-recovery-title" className="text-base font-semibold tracking-tight">
                Reset Your Security PIN
              </h2>
              <p className="text-xs text-[#8d9a92] mt-0.5">
                Verify your account password to safely set a new Security PIN.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close recovery dialog"
            className="p-1.5 rounded-lg text-[#8d9a92] hover:text-white hover:bg-white/[0.06]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {userEmail && (
          <div className="px-3 py-2 rounded-xl bg-white/[0.04] border border-white/[0.08] text-xs text-[#A0AAA4]">
            Account: <span className="text-[#F5F7F5] font-medium">{userEmail}</span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="p-3 rounded-xl bg-[#FF7A7A]/10 border border-[#FF7A7A]/30 text-[#ffb4b4] text-xs flex items-center gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {otpNote && (
          <div className="p-3 rounded-xl bg-[#8BEE42]/10 border border-[#8BEE42]/25 text-[#c7f99d] text-xs">
            {otpNote}
          </div>
        )}

        <form onSubmit={(e) => void handleVerifyPassword(e)} className="space-y-4">
          <div>
            <label htmlFor="pin-recovery-password" className="block text-xs font-medium text-[#A0AAA4] mb-1.5">
              Account Password
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-[#68736C] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="pin-recovery-password"
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your account password"
                className="w-full pl-9 pr-3 py-2.5 text-sm rounded-xl bg-[#151a17] border border-white/[0.1] text-[#F5F7F5] placeholder:text-[#68736C] focus:outline-none focus:border-[#8BEE42]"
              />
            </div>
          </div>

          {!showOtpField ? (
            <button
              type="button"
              disabled={otpBusy}
              onClick={() => void handleRequestOtp()}
              className="inline-flex items-center gap-1.5 text-xs text-[#8BEE42] hover:underline disabled:opacity-50"
            >
              <Mail className="w-3.5 h-3.5" />
              <span>{otpBusy ? 'Sending code...' : 'Also verify with email recovery code (optional)'}</span>
            </button>
          ) : (
            <div>
              <label htmlFor="pin-recovery-otp" className="block text-xs font-medium text-[#A0AAA4] mb-1.5">
                6-Digit Email Recovery Code (Optional)
              </label>
              <input
                id="pin-recovery-otp"
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={emailOtp}
                onChange={(e) => setEmailOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="Enter 6-digit code from email"
                className="w-full px-3 py-2.5 text-sm tracking-widest rounded-xl bg-[#151a17] border border-white/[0.1] text-[#F5F7F5] placeholder:text-[#68736C] focus:outline-none focus:border-[#8BEE42]"
              />
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={handleClose}
              className="px-4 py-2 rounded-xl text-xs font-medium text-[#A0AAA4] bg-white/[0.05] hover:bg-white/[0.1]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-gradient-to-r from-[#8BEE42] to-[#22C55E] text-[#06130a] hover:brightness-105 disabled:opacity-50"
            >
              {busy ? 'Verifying...' : 'Verify & Reset PIN'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
