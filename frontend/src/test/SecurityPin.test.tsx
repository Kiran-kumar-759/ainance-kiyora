import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { SecurityPinCard } from '../components/security/SecurityPinCard';
import { PinRecoveryModal } from '../components/security/PinRecoveryModal';
import { SecurityPinSettingsPanel } from '../components/security/SecurityPinSettingsPanel';
import { ToastProvider } from '../components/ui/ToastProvider';
import { TransfersPage } from '../pages/finance/TransfersPage';
import { authApi } from '../services/authApi';
import { financeApi } from '../services/financeApi';

const mockSetupPin = vi.fn();
const mockLockApp = vi.fn();
const mockRefreshPinStatus = vi.fn();
const mockRefreshUser = vi.fn();

const mockPinStatus = {
  pin_enabled: true,
  pin_length: 6 as const,
  pin_setup_required: false,
  is_locked: false,
  is_rate_locked: false,
  retry_after_seconds: null,
  attempts_remaining: 5,
  pin_updated_at: '2026-12-01T10:00:00Z',
  pin_last_verified_at: '2026-12-01T10:05:00Z',
  pin_auto_lock_seconds: 300,
  pin_require_for_sensitive_actions: false,
  last_activity_at: '2026-12-01T10:05:00Z',
};

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: {
      id: 'user-pin-1',
      email: 'aarav@example.in',
      full_name: 'Aarav Mehta',
      is_active: true,
      is_email_verified: true,
      onboarding_completed: true,
      pin_enabled: true,
      pin_length: 6,
      pin_updated_at: '2026-12-01T10:00:00Z',
      pin_auto_lock_seconds: 300,
      pin_require_for_sensitive_actions: false,
      created_at: '2026-11-01T00:00:00Z',
      last_login_at: '2026-12-01T09:00:00Z',
    },
    pinStatus: mockPinStatus,
    isPinLocked: false,
    isAuthenticated: true,
    isLoading: false,
    error: null,
    setupPin: mockSetupPin,
    lockApp: mockLockApp,
    refreshPinStatus: mockRefreshPinStatus,
    refreshUser: mockRefreshUser,
  }),
  useOptionalAuth: () => ({
    user: {
      id: 'user-pin-1',
      email: 'aarav@example.in',
      full_name: 'Aarav Mehta',
      pin_enabled: true,
      pin_length: 6,
    },
    pinStatus: mockPinStatus,
  }),
}));

vi.mock('../services/financeApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/financeApi')>();
  return {
    ...actual,
    financeApi: {
      ...actual.financeApi,
      listAccounts: vi.fn(),
      listTransfers: vi.fn(),
      executeTransfer: vi.fn(),
      reverseTransfer: vi.fn(),
    },
  };
});

vi.mock('../services/authApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/authApi')>();
  return {
    ...actual,
    authApi: {
      ...actual.authApi,
      verifyPin: vi.fn(),
      reauthSensitiveAction: vi.fn(),
      changePin: vi.fn(),
      disablePin: vi.fn(),
      requestPinRecoveryOtp: vi.fn(),
      verifyPasswordForPinReset: vi.fn(),
      confirmPinReset: vi.fn(),
      updatePinSecuritySettings: vi.fn(),
      logoutOthers: vi.fn(),
    },
  };
});

describe('Security PIN UI & Settings Management', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('completes 6-digit PIN setup and confirmation with leading zeros and keypad', async () => {
    const onSavePin = vi.fn().mockResolvedValue(undefined);
    const onComplete = vi.fn();

    render(
      <SecurityPinCard
        flow="setup"
        username="Aarav Mehta"
        initialLength={6}
        allowLengthSwitch
        onSavePin={onSavePin}
        onComplete={onComplete}
      />
    );

    expect(screen.getByRole('heading', { name: 'Set Your Secure PIN' })).toBeInTheDocument();
    expect(screen.getByText('Add a secure PIN to protect your account.')).toBeInTheDocument();

    const setBtn = screen.getByRole('button', { name: 'Set PIN' });
    expect(setBtn).toBeDisabled();

    // Enter leading-zero 6-digit PIN via keypad buttons
    for (const d of ['0', '0', '4', '2', '1', '9']) {
      fireEvent.click(screen.getByRole('button', { name: d }));
    }
    expect(setBtn).not.toBeDisabled();
    fireEvent.click(setBtn);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Confirm Your PIN' })).toBeInTheDocument();
      expect(screen.getByText('Re-enter your PIN to confirm.')).toBeInTheDocument();
    });

    // Enter mismatched PIN first -> error message
    for (const d of ['0', '0', '4', '2', '1', '8']) {
      fireEvent.click(screen.getByRole('button', { name: d }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Confirm PIN' }));
    expect(screen.getByText(/PINs do not match/i)).toBeInTheDocument();

    // Re-enter matching PIN via physical keyboard
    for (const d of ['0', '0', '4', '2', '1', '9']) {
      fireEvent.keyDown(window, { key: d });
    }
    fireEvent.click(screen.getByRole('button', { name: 'Confirm PIN' }));

    await waitFor(() => {
      expect(onSavePin).toHaveBeenCalledWith('004219', 6);
    });
  });

  it('supports returning user unlock screen, username greeting, backspace, wrong PIN, and network errors', async () => {
    const onVerify = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        locked: false,
        attempts_left: 4,
        message: 'Incorrect PIN. Please try again.',
      })
      .mockRejectedValueOnce(new Error('Network offline'))
      .mockResolvedValueOnce({
        ok: true,
        unlocked: true,
        message: 'Authentication successful.',
      });

    render(
      <SecurityPinCard
        flow="unlock"
        username="Aarav Mehta"
        initialLength={4}
        onVerifyPin={onVerify}
        onForgotPin={vi.fn()}
      />
    );

    expect(screen.getByRole('heading', { name: 'Welcome Back, Aarav Mehta!' })).toBeInTheDocument();
    expect(screen.getByText('Enter your security PIN to continue.')).toBeInTheDocument();

    // Test Backspace removes digit cleanly
    fireEvent.keyDown(window, { key: '1' });
    fireEvent.keyDown(window, { key: 'Backspace' });
    expect(onVerify).not.toHaveBeenCalled();

    // Non-numeric key is ignored
    fireEvent.keyDown(window, { key: 'a' });
    expect(onVerify).not.toHaveBeenCalled();

    // Enter 4 wrong digits -> triggers auto-verify
    for (const d of ['9', '9', '9', '9']) {
      fireEvent.keyDown(window, { key: d });
    }
    await waitFor(() => {
      expect(onVerify).toHaveBeenCalledWith('9999');
      expect(screen.getByText(/Verifying your identity/i)).toBeInTheDocument();
    });

    await waitFor(
      () => {
        expect(screen.getByText(/Incorrect PIN\. Please try again\./i)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '1' })).not.toBeDisabled();
      },
      { timeout: 2500 }
    );

    // Network error should not show wrong-PIN attempts message
    for (const d of ['1', '2', '3', '4']) {
      fireEvent.keyDown(window, { key: d });
    }
    await waitFor(
      () => {
        expect(screen.getByText(/Network offline/i)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '1' })).not.toBeDisabled();
      },
      { timeout: 2500 }
    );

    // Correct PIN succeeds with Authentication Successful
    for (const d of ['0', '7', '8', '9']) {
      fireEvent.keyDown(window, { key: d });
    }
    await waitFor(() => {
      expect(onVerify).toHaveBeenLastCalledWith('0789');
      expect(screen.getByText(/Authentication Successful/i)).toBeInTheDocument();
    });
  });

  it('handles Forgot PIN password verification and email OTP request', async () => {
    vi.mocked(authApi.requestPinRecoveryOtp).mockResolvedValue({
      message: 'OTP dispatched.',
      expires_in_seconds: 600,
      email_otp_sent: true,
    });
    vi.mocked(authApi.verifyPasswordForPinReset).mockResolvedValue({
      message: 'Identity verified.',
      reset_token: 'reset-tok-123456',
      expires_in_seconds: 600,
      email_otp_sent: false,
    });

    render(
      <PinRecoveryModal
        isOpen
        userEmail="aarav@example.in"
        initialPinLength={6}
        onClose={vi.fn()}
        onRecovered={vi.fn()}
      />
    );

    fireEvent.click(screen.getByText(/Also verify with email recovery code/i));
    await waitFor(() => {
      expect(authApi.requestPinRecoveryOtp).toHaveBeenCalledTimes(1);
    });

    fireEvent.change(screen.getByLabelText(/Account Password/i), {
      target: { value: 'StrongPass#2026' },
    });
    fireEvent.change(screen.getByLabelText(/6-Digit Email Recovery Code/i), {
      target: { value: '123456' },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Verify & Reset PIN/i }));
    });

    await waitFor(() => {
      expect(authApi.verifyPasswordForPinReset).toHaveBeenCalledWith('StrongPass#2026', '123456');
      expect(screen.getByRole('heading', { name: 'Create New Security PIN' })).toBeInTheDocument();
    });
  });

  it('renders Settings Security & Privacy controls and updates auto-lock & manual lock', async () => {
    vi.mocked(authApi.updatePinSecuritySettings).mockResolvedValue({
      ...mockPinStatus,
      pin_auto_lock_seconds: 900,
    });
    vi.mocked(authApi.logoutOthers).mockResolvedValue({
      message: 'Signed out from 1 other active session(s).',
    });

    render(
      <SecurityPinSettingsPanel
        sessions={[
          {
            id: 's-1',
            created_at: '2026-12-01T09:00:00Z',
            expires_at: '2026-12-08T09:00:00Z',
            last_used_at: '2026-12-01T10:00:00Z',
            user_agent: 'Chrome Linux',
            ip_address: '127.0.0.1',
            is_current: true,
          },
          {
            id: 's-2',
            created_at: '2026-11-30T09:00:00Z',
            expires_at: '2026-12-07T09:00:00Z',
            last_used_at: '2026-11-30T10:00:00Z',
            user_agent: 'Mobile Safari',
            ip_address: '127.0.0.2',
            is_current: false,
          },
        ]}
        onSessionsChanged={vi.fn()}
      />
    );

    expect(screen.getByText('Enabled')).toBeInTheDocument();
    expect(screen.getByText('6-digit PIN')).toBeInTheDocument();

    // Update auto-lock dropdown
    fireEvent.change(screen.getByLabelText(/Automatic Application Lock/i), {
      target: { value: '900' },
    });
    await waitFor(() => {
      expect(authApi.updatePinSecuritySettings).toHaveBeenCalledWith({
        pin_auto_lock_seconds: 900,
      });
    });

    // Lock Now button invokes lockApp
    fireEvent.click(screen.getByRole('button', { name: /Lock Now/i }));
    expect(mockLockApp).toHaveBeenCalledTimes(1);

    // Sign out other sessions
    fireEvent.click(screen.getByRole('button', { name: /Sign Out Other Sessions/i }));
    await waitFor(() => {
      expect(authApi.logoutOthers).toHaveBeenCalledTimes(1);
    });
  });

  it('locks fund transfers on TransfersPage behind Security PIN verification', async () => {
    vi.mocked(financeApi.listAccounts).mockResolvedValue([
      {
        id: 'acc-1',
        user_id: 'user-pin-1',
        name: 'HDFC Savings',
        account_type: 'savings',
        institution_name: 'HDFC Bank',
        account_identifier: '1234',
        currency: 'INR',
        opening_balance: '10000.00',
        current_balance: '10000.00',
        status: 'active',
        source: 'manual',
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      },
      {
        id: 'acc-2',
        user_id: 'user-pin-1',
        name: 'SBI Wallet',
        account_type: 'digital_wallet',
        institution_name: 'SBI',
        account_identifier: '5678',
        currency: 'INR',
        opening_balance: '500.00',
        current_balance: '500.00',
        status: 'active',
        source: 'manual',
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      },
    ]);
    vi.mocked(financeApi.listTransfers).mockResolvedValue([]);
    vi.mocked(authApi.reauthSensitiveAction).mockResolvedValue({
      reauth_token: 'transfer-pin-tok-1',
      expires_in_seconds: 300,
    });
    vi.mocked(financeApi.executeTransfer).mockResolvedValue({
      id: 'tr-1',
      user_id: 'user-pin-1',
      source_account_id: 'acc-1',
      source_account_name: 'HDFC Savings',
      destination_account_id: 'acc-2',
      destination_account_name: 'SBI Wallet',
      amount: '1500.00',
      currency: 'INR',
      transfer_date: '2026-12-01',
      status: 'completed',
      created_at: '2026-12-01T10:00:00Z',
    });

    render(
      <ToastProvider>
        <TransfersPage onNavigate={vi.fn()} />
      </ToastProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('PIN Protected')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByPlaceholderText('0.00'), { target: { value: '1500' } });
    fireEvent.click(screen.getByRole('button', { name: /Verify PIN & Transfer Funds/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Authorize Fund Transfer' })).toBeInTheDocument();
    });
    expect(financeApi.executeTransfer).not.toHaveBeenCalled();

    // Enter 6-digit Security PIN
    for (const d of ['0', '1', '9', '2', '8', '3']) {
      fireEvent.keyDown(window, { key: d });
    }

    await waitFor(
      () => {
        expect(authApi.reauthSensitiveAction).toHaveBeenCalledWith('019283');
        expect(financeApi.executeTransfer).toHaveBeenCalledWith(
          expect.objectContaining({
            source_account_id: 'acc-1',
            destination_account_id: 'acc-2',
            amount: '1500',
          }),
          'transfer-pin-tok-1'
        );
      },
      { timeout: 3000 }
    );
  });
});

describe('Security PIN Enter Key & Wrong Recovery Password Guard', () => {
  it('submits PIN setup via Enter key even when 4-digit/6-digit toggle button holds focus', async () => {
    const onSavePin = vi.fn().mockResolvedValue(undefined);

    render(
      <SecurityPinCard
        flow="setup"
        username="Aarav Mehta"
        initialLength={6}
        allowLengthSwitch
        onSavePin={onSavePin}
      />
    );

    const fourDigitBtn = screen.getByRole('button', { name: '4-digit PIN' });
    fireEvent.click(fourDigitBtn);
    fourDigitBtn.focus();

    for (const d of ['1', '2', '3', '4']) {
      fireEvent.keyDown(fourDigitBtn, { key: d });
    }
    fireEvent.keyDown(fourDigitBtn, { key: 'Enter' });

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Confirm Your PIN' })).toBeInTheDocument();
    });

    for (const d of ['1', '2', '3', '4']) {
      fireEvent.keyDown(window, { key: d });
    }
    fireEvent.keyDown(window, { key: 'Enter' });

    await waitFor(() => {
      expect(onSavePin).toHaveBeenCalledWith('1234', 4);
    });
  });

  it('throws inline error on wrong recovery password without emitting session-expired logout', async () => {
    const expiredSpy = vi.fn();
    window.addEventListener('pfm:session-expired', expiredSpy);

    const actualAuthModule = await vi.importActual<typeof import('../services/authApi')>(
      '../services/authApi'
    );

    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ detail: 'Account password verification failed.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })
    ) as unknown as typeof fetch;

    try {
      await expect(
        actualAuthModule.authApi.verifyPasswordForPinReset('WrongPass123')
      ).rejects.toThrow(/Account password verification failed\./i);
      expect(expiredSpy).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = origFetch;
      window.removeEventListener('pfm:session-expired', expiredSpy);
    }

    vi.mocked(authApi.verifyPasswordForPinReset).mockRejectedValueOnce(
      new Error('Account password verification failed.')
    );

    render(
      <PinRecoveryModal
        isOpen
        userEmail="spider@gmail.com"
        initialPinLength={6}
        onClose={vi.fn()}
        onRecovered={vi.fn()}
      />
    );

    fireEvent.change(screen.getByLabelText(/Account Password/i), {
      target: { value: 'WrongPass123' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Verify & Reset PIN/i }));
    });

    await waitFor(() => {
      expect(screen.getByText(/Account password verification failed\./i)).toBeInTheDocument();
    });
  });
});
