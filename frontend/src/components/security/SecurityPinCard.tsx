import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PinLength, PinVerifyResult } from '../../types/pin';
import './securityPin.css';

const KEY_LETTERS: Record<number, string> = {
  2: 'ABC',
  3: 'DEF',
  4: 'GHI',
  5: 'JKL',
  6: 'MNO',
  7: 'PQRS',
  8: 'TUV',
  9: 'WXYZ',
};

const PAD_DIGITS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

type PinFlowStage = 'set' | 'confirm' | 'unlock' | 'verify_current';
type AuthOverlayState = 'hidden' | 'verify' | 'ok' | 'bad';

export interface SecurityPinCardProps {
  /** 'setup' = Set -> Confirm -> Done; 'unlock' = Unlock Welcome Back screen; 'reauth' = Verify current PIN */
  flow: 'setup' | 'unlock' | 'reauth';
  username?: string;
  initialLength?: PinLength;
  allowLengthSwitch?: boolean;
  isOverlay?: boolean;
  initialRetryAfterSeconds?: number | null;
  customHeading?: string;
  customSubtitle?: string;
  confirmStepHeading?: string;
  confirmStepSubtitle?: string;
  doneButtonLabel?: string;
  onSavePin?: (pin: string, length: PinLength) => Promise<void>;
  onVerifyPin?: (pin: string) => Promise<PinVerifyResult>;
  onForgotPin?: () => void;
  onSignOut?: () => void;
  onCancel?: () => void;
  onComplete?: () => void;
}

function constantTimeMatch(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export const SecurityPinCard: React.FC<SecurityPinCardProps> = ({
  flow,
  username = 'User',
  initialLength = 6,
  allowLengthSwitch = false,
  isOverlay = false,
  initialRetryAfterSeconds = null,
  customHeading,
  customSubtitle,
  confirmStepHeading,
  confirmStepSubtitle,
  doneButtonLabel = 'Continue to Dashboard',
  onSavePin,
  onVerifyPin,
  onForgotPin,
  onSignOut,
  onCancel,
  onComplete,
}) => {
  const [pinLength, setPinLength] = useState<PinLength>(initialLength);
  const [stage, setStage] = useState<PinFlowStage>(
    flow === 'setup' ? 'set' : flow === 'reauth' ? 'verify_current' : 'unlock'
  );
  const [firstPin, setFirstPin] = useState<string>('');
  const [digits, setDigits] = useState<string[]>([]);
  const [busy, setBusy] = useState<boolean>(false);
  const [swapping, setSwapping] = useState<boolean>(false);
  const [shaking, setShaking] = useState<boolean>(false);
  const [message, setMessage] = useState<{ text: string; neutral?: boolean } | null>(null);
  const [retryAfterSec, setRetryAfterSec] = useState<number>(
    initialRetryAfterSeconds && initialRetryAfterSeconds > 0 ? initialRetryAfterSeconds : 0
  );
  const [done, setDone] = useState<boolean>(false);
  const [leaving, setLeaving] = useState<boolean>(false);
  const [authState, setAuthState] = useState<AuthOverlayState>('hidden');
  const [authTitle, setAuthTitle] = useState<string>('');
  const [authBody, setAuthBody] = useState<string>('');

  const timersRef = useRef<number[]>([]);
  const prefersReducedMotion = useMemo(
    () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    []
  );

  const registerTimer = (id: number) => {
    timersRef.current.push(id);
    return id;
  };

  useEffect(() => {
    return () => {
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current = [];
    };
  }, []);

  useEffect(() => {
    setPinLength(initialLength);
  }, [initialLength]);

  // Countdown timer when rate-limited/locked after failed attempts
  useEffect(() => {
    if (retryAfterSec <= 0) return;
    const interval = window.setInterval(() => {
      setRetryAfterSec((prev) => {
        if (prev <= 1) {
          setMessage(null);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [retryAfterSec > 0]);

  const isLockedOut = retryAfterSec > 0;
  const inputDisabled = busy || isLockedOut || done || authState !== 'hidden';

  const triggerShake = useCallback((errorMsg: string) => {
    setMessage({ text: errorMsg, neutral: false });
    setShaking(false);
    window.requestAnimationFrame(() => setShaking(true));
    setDigits([]);
    registerTimer(window.setTimeout(() => setShaking(false), 480));
  }, []);

  const transitionToStage = useCallback((next: PinFlowStage) => {
    setDigits([]);
    setMessage(null);
    setSwapping(true);
    registerTimer(
      window.setTimeout(() => {
        setStage(next);
        setSwapping(false);
      }, prefersReducedMotion ? 10 : 180)
    );
  }, [prefersReducedMotion]);

  const runBackendVerify = useCallback(
    async (pinValue: string) => {
      if (!onVerifyPin) return;
      setBusy(true);
      setAuthState('verify');
      setAuthTitle('Verifying your identity...');
      setAuthBody('Securely checking your credentials.');

      let result: PinVerifyResult;
      try {
        result = await onVerifyPin(pinValue);
      } catch (err: unknown) {
        const netMsg =
          err instanceof Error && err.message
            ? err.message
            : 'We could not reach the server. Check your connection and try again.';
        setAuthState('bad');
        setAuthTitle('Verification unavailable');
        setAuthBody(netMsg);
        registerTimer(
          window.setTimeout(() => {
            setAuthState('hidden');
            setAuthTitle('');
            setAuthBody('');
            setBusy(false);
            setDigits([]);
            setMessage({ text: netMsg, neutral: true });
          }, prefersReducedMotion ? 350 : 950)
        );
        return;
      }

      if (result.networkError) {
        setAuthState('bad');
        setAuthTitle('Connection Error');
        setAuthBody(result.message);
        registerTimer(
          window.setTimeout(() => {
            setAuthState('hidden');
            setAuthTitle('');
            setAuthBody('');
            setBusy(false);
            setDigits([]);
            setMessage({ text: result.message, neutral: true });
          }, prefersReducedMotion ? 350 : 950)
        );
        return;
      }

      if (result.ok) {
        setAuthState('ok');
        setAuthTitle('Authentication Successful');
        setAuthBody(
          flow === 'reauth'
            ? 'Security PIN verified. Completing your action...'
            : 'Welcome back! Redirecting to your dashboard...'
        );
        registerTimer(
          window.setTimeout(() => {
            setLeaving(true);
            registerTimer(
              window.setTimeout(() => {
                setBusy(false);
                onComplete?.();
              }, prefersReducedMotion ? 50 : 320)
            );
          }, prefersReducedMotion ? 200 : 950)
        );
        return;
      }

      const attemptsText =
        typeof result.attempts_left === 'number' && !result.locked
          ? ` ${result.attempts_left} attempt${result.attempts_left === 1 ? '' : 's'} left.`
          : '';
      const errMsg = `${result.message || 'Incorrect PIN. Please try again.'}${attemptsText}`;

      setAuthState('bad');
      setAuthTitle(result.locked ? 'Too Many Attempts' : 'Incorrect PIN');
      setAuthBody(errMsg);
      registerTimer(
        window.setTimeout(() => {
          setAuthState('hidden');
          setAuthTitle('');
          setAuthBody('');
          setBusy(false);
          if (result.locked && result.retry_after_seconds) {
            setRetryAfterSec(result.retry_after_seconds);
          }
          triggerShake(errMsg);
        }, prefersReducedMotion ? 350 : 900)
      );
    },
    [flow, onComplete, onVerifyPin, prefersReducedMotion, triggerShake]
  );

  const handleSubmit = useCallback(
    async (explicitPin?: string) => {
      const joined = explicitPin ?? digits.join('');
      if (busy || isLockedOut || joined.length < pinLength) return;

      if (stage === 'set') {
        setFirstPin(joined);
        transitionToStage('confirm');
        return;
      }

      if (stage === 'confirm') {
        if (!constantTimeMatch(joined, firstPin)) {
          triggerShake('PINs do not match. Please try again.');
          return;
        }
        if (!onSavePin) {
          setDone(true);
          setFirstPin('');
          setDigits([]);
          return;
        }
        setBusy(true);
        setAuthState('verify');
        setAuthTitle('Securing your PIN...');
        setAuthBody('Encrypting and storing your security credentials.');
        try {
          await onSavePin(joined, pinLength);
          setFirstPin('');
          setDigits([]);
          setAuthState('ok');
          setAuthTitle('Security PIN Configured');
          setAuthBody('Redirecting to your FinSight AI dashboard...');
          registerTimer(
            window.setTimeout(() => {
              setAuthState('hidden');
              setDone(true);
              setBusy(false);
              if (onComplete) {
                registerTimer(
                  window.setTimeout(() => {
                    onComplete();
                  }, prefersReducedMotion ? 150 : 750)
                );
              }
            }, prefersReducedMotion ? 200 : 850)
          );
        } catch (err: unknown) {
          const msg =
            err instanceof Error && err.message
              ? err.message
              : 'We could not save your PIN. Please try again.';
          setAuthState('hidden');
          setBusy(false);
          triggerShake(msg);
        }
        return;
      }

      // unlock or verify_current
      await runBackendVerify(joined);
    },
    [
      busy,
      digits,
      firstPin,
      isLockedOut,
      onComplete,
      onSavePin,
      pinLength,
      prefersReducedMotion,
      runBackendVerify,
      stage,
      transitionToStage,
      triggerShake,
    ]
  );

  const pressDigit = useCallback(
    (d: string) => {
      if (inputDisabled) return;
      setMessage(null);
      setDigits((prev) => {
        if (prev.length >= pinLength) return prev;
        const next = [...prev, d];
        if ((stage === 'unlock' || stage === 'verify_current') && next.length === pinLength) {
          void runBackendVerify(next.join(''));
        }
        return next;
      });
    },
    [inputDisabled, pinLength, runBackendVerify, stage]
  );

  const pressBackspace = useCallback(() => {
    if (inputDisabled) return;
    setMessage(null);
    setDigits((prev) => prev.slice(0, -1));
  }, [inputDisabled]);

  const pressClear = useCallback(() => {
    if (inputDisabled) return;
    setMessage(null);
    setDigits([]);
  }, [inputDisabled]);

  // Physical keyboard + numeric pad + paste support
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || inputDisabled) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        pressDigit(e.key);
      } else if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        pressBackspace();
      } else if (e.key === 'Escape') {
        if (digits.length > 0) {
          e.preventDefault();
          pressClear();
        } else if (onCancel) {
          e.preventDefault();
          onCancel();
        }
      } else if (
        e.key === 'Enter' &&
        stage !== 'unlock' &&
        stage !== 'verify_current' &&
        digits.length === pinLength
      ) {
        const activeEl = document.activeElement as HTMLElement | null;
        if (!activeEl?.classList.contains('fs-pin-lnk')) {
          e.preventDefault();
          void handleSubmit();
        }
      }
    };

    const onPaste = (e: ClipboardEvent) => {
      if (inputDisabled) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      const raw = (e.clipboardData?.getData('text') || '').trim();
      if (!raw) return;
      e.preventDefault();
      if (!/^\d+$/.test(raw)) {
        setMessage({ text: 'Paste numeric digits only.', neutral: false });
        return;
      }
      const sliced = raw.slice(0, pinLength).split('');
      setMessage(null);
      setDigits(sliced);
      if ((stage === 'unlock' || stage === 'verify_current') && sliced.length === pinLength) {
        void runBackendVerify(sliced.join(''));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('paste', onPaste);
    };
  }, [
    digits.length,
    handleSubmit,
    inputDisabled,
    onCancel,
    pinLength,
    pressBackspace,
    pressClear,
    pressDigit,
    runBackendVerify,
    stage,
  ]);

  const formattedCountdown = useMemo(() => {
    if (retryAfterSec <= 0) return '';
    const mins = Math.floor(retryAfterSec / 60);
    const secs = String(retryAfterSec % 60).padStart(2, '0');
    return `${mins}:${secs}`;
  }, [retryAfterSec]);

  const copy = useMemo(() => {
    if (stage === 'confirm') {
      return {
        heading: confirmStepHeading || 'Confirm Your PIN',
        subtitle: confirmStepSubtitle || 'Re-enter your PIN to confirm.',
        cta: 'Confirm PIN',
      };
    }
    if (stage === 'unlock') {
      return {
        heading: customHeading || `Welcome Back, ${username}!`,
        subtitle: customSubtitle || 'Enter your security PIN to continue.',
        cta: '',
      };
    }
    if (stage === 'verify_current') {
      return {
        heading: customHeading || 'Verify Security PIN',
        subtitle: customSubtitle || 'Enter your security PIN to authorize this action.',
        cta: '',
      };
    }
    return {
      heading: customHeading || 'Set Your Secure PIN',
      subtitle: customSubtitle || 'Add a secure PIN to protect your account.',
      cta: 'Set PIN',
    };
  }, [confirmStepHeading, confirmStepSubtitle, customHeading, customSubtitle, stage, username]);

  const activeMessage = isLockedOut
    ? { text: `Too many failed attempts. Try again in ${formattedCountdown}.`, neutral: false }
    : message;

  return (
    <div className={`fs-pin-shell ${isOverlay ? 'is-overlay' : ''}`}>
      <main
        className={`fs-pin-card ${swapping ? 'fs-pin-sw' : ''} ${leaving ? 'fs-pin-leave' : ''}`}
        aria-busy={busy}
      >
        {!done ? (
          <>
            <div className="fs-pin-top">
              <div className="fs-pin-shield" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
                  <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
                </svg>
              </div>

              <h1 className="fs-pin-title">{copy.heading}</h1>
              <p className="fs-pin-sub">{copy.subtitle}</p>

              {allowLengthSwitch && stage === 'set' && (
                <div className="fs-pin-len-toggle" role="group" aria-label="PIN digit length">
                  <button
                    type="button"
                    className={`fs-pin-len-btn ${pinLength === 6 ? 'active' : ''}`}
                    onClick={() => {
                      setPinLength(6);
                      setDigits([]);
                      setMessage(null);
                    }}
                  >
                    6-digit PIN
                  </button>
                  <button
                    type="button"
                    className={`fs-pin-len-btn ${pinLength === 4 ? 'active' : ''}`}
                    onClick={() => {
                      setPinLength(4);
                      setDigits([]);
                      setMessage(null);
                    }}
                  >
                    4-digit PIN
                  </button>
                </div>
              )}

              <div
                className={`fs-pin-boxes ${pinLength === 6 ? 'six' : ''} ${shaking ? 'shake' : ''}`}
                role="group"
                aria-label={`${pinLength}-digit PIN entry`}
              >
                {Array.from({ length: pinLength }).map((_, idx) => {
                  const filled = idx < digits.length;
                  const active = idx === digits.length && !busy && !isLockedOut;
                  return (
                    <div
                      key={idx}
                      className={`fs-pin-box ${filled ? 'filled' : ''} ${active ? 'on' : ''}`}
                      aria-hidden="true"
                    >
                      {filled ? <span>{'\u2022'}</span> : null}
                    </div>
                  );
                })}
              </div>

              <p
                className={`fs-pin-msg ${activeMessage?.neutral ? 'neutral' : ''}`}
                role="alert"
                aria-live="polite"
              >
                {activeMessage?.text || ''}
              </p>

              <div className="fs-pin-links">
                {stage === 'confirm' && (
                  <button
                    type="button"
                    className="fs-pin-lnk"
                    onClick={() => {
                      setFirstPin('');
                      transitionToStage('set');
                    }}
                  >
                    Start over
                  </button>
                )}
                {stage === 'unlock' && onForgotPin && (
                  <button type="button" className="fs-pin-lnk" onClick={onForgotPin}>
                    Forgot PIN?
                  </button>
                )}
                {stage === 'unlock' && onSignOut && (
                  <button type="button" className="fs-pin-lnk" onClick={onSignOut}>
                    Sign out
                  </button>
                )}
                {onCancel && (
                  <button type="button" className="fs-pin-lnk" onClick={onCancel}>
                    Cancel
                  </button>
                )}
              </div>
            </div>

            {stage !== 'unlock' && stage !== 'verify_current' && (
              <button
                type="button"
                className="fs-pin-go"
                disabled={digits.length < pinLength || inputDisabled}
                onClick={() => void handleSubmit()}
              >
                {copy.cta}
              </button>
            )}

            <div
              className={`fs-pin-pad ${inputDisabled ? 'disabled' : ''}`}
              aria-disabled={inputDisabled}
            >
              {PAD_DIGITS.map((d) => (
                <button
                  key={d}
                  type="button"
                  className="fs-pin-key"
                  disabled={inputDisabled}
                  aria-label={String(d)}
                  onClick={() => pressDigit(String(d))}
                >
                  <b>{d}</b>
                  <i>{KEY_LETTERS[d] || ''}</i>
                </button>
              ))}
              {digits.length > 0 ? (
                <button
                  type="button"
                  className="fs-pin-key"
                  disabled={inputDisabled}
                  aria-label="Clear PIN"
                  onClick={pressClear}
                >
                  <span className="text-xs font-medium text-[#8d9a92]">Clear</span>
                </button>
              ) : (
                <span className="fs-pin-key sp" aria-hidden="true" />
              )}
              <button
                type="button"
                className="fs-pin-key"
                disabled={inputDisabled}
                aria-label="0"
                onClick={() => pressDigit('0')}
              >
                <b>0</b>
                <i />
              </button>
              <button
                type="button"
                className="fs-pin-key"
                disabled={inputDisabled}
                aria-label="Delete last digit"
                onClick={pressBackspace}
              >
                <svg
                  width="24"
                  height="24"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M20 5H9l-7 7 7 7h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2Z" />
                  <line x1="18" x2="12" y1="9" y2="15" />
                  <line x1="12" x2="18" y1="9" y2="15" />
                </svg>
              </button>
            </div>
            <div className="fs-pin-hi" aria-hidden="true" />
          </>
        ) : (
          <div className="fs-pin-done" role="status">
            <div className="fs-pin-tick">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              </svg>
            </div>
            <h1 className="fs-pin-title">PIN created</h1>
            <p className="fs-pin-sub">
              Your Security PIN is active. Redirecting to your FinSight AI workspace...
            </p>
            {onComplete && (
              <button type="button" className="fs-pin-go" onClick={onComplete}>
                {doneButtonLabel}
              </button>
            )}
          </div>
        )}

        {/* Glowing Verification Sphere Overlay (States 1-4) */}
        <div
          className={`fs-pin-auth ${authState !== 'hidden' ? 'visible' : ''} ${
            authState === 'ok' ? 'ok' : authState === 'bad' ? 'bad' : ''
          }`}
          role="status"
          aria-live="polite"
        >
          <div className="fs-pin-orb" aria-hidden="true">
            <span className="glow" />
            <span className="sph" />
            <span className="wisp" />
            <span className="wisp b" />
            <span className="pt" style={{ ['--f' as string]: '.42', ['--d' as string]: '5s', ['--o' as string]: '0s' }} />
            <span className="pt" style={{ ['--f' as string]: '.5', ['--d' as string]: '6.5s', ['--o' as string]: '-1.2s' }} />
            <span className="pt" style={{ ['--f' as string]: '.36', ['--d' as string]: '4.2s', ['--o' as string]: '-2.1s' }} />
            <span className="pt" style={{ ['--f' as string]: '.46', ['--d' as string]: '7s', ['--o' as string]: '-3.4s' }} />
            <span className="pt" style={{ ['--f' as string]: '.3', ['--d' as string]: '5.6s', ['--o' as string]: '-0.6s' }} />
            <span className="pt" style={{ ['--f' as string]: '.54', ['--d' as string]: '8s', ['--o' as string]: '-4.4s' }} />
            <svg className="sh" viewBox="0 0 24 24">
              <path
                className="s"
                d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"
              />
              <path className="c" d="M7.5 12.5l3 3 6-6.5" />
            </svg>
          </div>
          <h2>{authTitle}</h2>
          <p>{authBody}</p>
        </div>
      </main>

      <div className="sr-only" aria-live="polite">
        {digits.length} of {pinLength} digits entered
      </div>
    </div>
  );
};
