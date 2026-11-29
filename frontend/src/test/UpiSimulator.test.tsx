import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { DesktopMobileUpiPanel } from '../components/upi/DesktopMobileUpiPanel';
import { MobileUpiSimulatorPage } from '../pages/upi/MobileUpiSimulatorPage';
import { upiSimulatorApi } from '../services/upiSimulatorApi';
import { useAuth } from '../context/AuthContext';

vi.mock('../services/upiSimulatorApi', () => ({
  upiSimulatorApi: {
    getContext: vi.fn(),
    createSession: vi.fn(),
    getSession: vi.fn(),
    revokeSession: vi.fn(),
    subscribeSessionEvents: vi.fn(() => () => {}),
    initiatePayment: vi.fn(),
    markPending: vi.fn(),
    processPayment: vi.fn(),
    cancelPayment: vi.fn(),
  },
}));

vi.mock('../context/AuthContext', () => ({
  useAuth: vi.fn(),
}));

describe('Mobile UPI Simulator Desktop & Mobile UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState({}, '', '/');
    vi.mocked(useAuth).mockReturnValue({
      isAuthenticated: true,
      user: { full_name: 'Kiran Test', email: 'kiran@example.in' },
    } as ReturnType<typeof useAuth>);
  });

  it('generates desktop QR session and displays real-time payment completion links', async () => {
    const onNavigate = vi.fn();
    vi.mocked(upiSimulatorApi.getContext).mockResolvedValue({
      demo_disclaimer: 'DEMO PAYMENT — No real money is transferred.',
      user_display_name: 'Kiran Test',
      session: null,
      accounts: [
        {
          id: 'acc-hdfc',
          name: 'HDFC Savings',
          account_type: 'savings',
          institution_name: 'HDFC Bank',
          account_identifier: 'XXXX1234',
          currency: 'INR',
          current_balance: '50000.00',
          source: 'demo_bank',
          status: 'active',
        },
      ],
      categories: [],
      recent_payments: [],
    });

    vi.mocked(upiSimulatorApi.createSession).mockResolvedValue({
      id: 'sess-1',
      user_id: 'u-1',
      status: 'active',
      single_use: true,
      selected_account_id: 'acc-hdfc',
      mobile_access_url: 'http://192.168.1.25:5173/upi-simulator?session=sess-1&token=tok-1',
      qr_svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
      network_origin: 'http://192.168.1.25:5173',
      is_loopback_fallback: false,
      expires_at: new Date(Date.now() + 600_000).toISOString(),
      mobile_connected_at: null,
      completed_at: null,
      revoked_at: null,
      created_at: new Date().toISOString(),
      session_token: 'tok-1',
      latest_payment: null,
      payments: [],
      demo_disclaimer: 'DEMO PAYMENT — No real money is transferred.',
    });

    render(<DesktopMobileUpiPanel onNavigate={onNavigate} />);

    await waitFor(() => {
      expect(screen.getByText('Pay from Mobile (Demo)')).toBeInTheDocument();
      expect(screen.getByText(/DEMO PAYMENT — No real money is transferred./i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Generate Mobile QR/i }));

    await waitFor(() => {
      expect(upiSimulatorApi.createSession).toHaveBeenCalled();
      expect(screen.getByAltText(/Scan QR to open Mobile UPI Demo Simulator/i)).toBeInTheDocument();
      expect(screen.getByText(/Waiting for phone/i)).toBeInTheDocument();
    });
  });

  it('completes full mobile UPI flow from entry through simulated PIN to receipt', async () => {
    const onNavigate = vi.fn();
    window.history.replaceState({}, '', '/upi-simulator?session=sess-2&token=tok-2');

    vi.mocked(upiSimulatorApi.getContext).mockResolvedValue({
      demo_disclaimer: 'DEMO PAYMENT — No real money is transferred.',
      user_display_name: 'Kiran Test',
      session: {
        id: 'sess-2',
        user_id: 'u-1',
        status: 'connected',
        single_use: true,
        selected_account_id: 'acc-sbi',
        mobile_access_url: 'http://192.168.1.25:5173/upi-simulator?session=sess-2',
        qr_svg: '<svg/>',
        network_origin: 'http://192.168.1.25:5173',
        is_loopback_fallback: false,
        expires_at: new Date(Date.now() + 600_000).toISOString(),
        mobile_connected_at: new Date().toISOString(),
        completed_at: null,
        revoked_at: null,
        created_at: new Date().toISOString(),
        session_token: null,
        latest_payment: null,
        payments: [],
        demo_disclaimer: 'DEMO PAYMENT — No real money is transferred.',
      },
      accounts: [
        {
          id: 'acc-sbi',
          name: 'SBI Savings',
          account_type: 'savings',
          institution_name: 'SBI',
          account_identifier: 'XXXX8888',
          currency: 'INR',
          current_balance: '12000.00',
          source: 'demo_bank',
          status: 'active',
        },
      ],
      categories: [],
      recent_payments: [],
    });

    const createdPayment = {
      id: 'pay-1',
      user_id: 'u-1',
      session_id: 'sess-2',
      account_id: 'acc-sbi',
      account_name: 'SBI Savings',
      institution_name: 'SBI',
      transaction_id: null,
      category_id: null,
      category_name: null,
      direction: 'outgoing' as const,
      amount: '250.00',
      currency: 'INR',
      merchant_payee: 'Swiggy Demo',
      simulated_upi_id: 'swiggy@okhdfc',
      description: 'Lunch',
      status: 'CREATED' as const,
      payment_reference: 'DEMOUPI-20261129-ABCDE12345',
      idempotency_key: 'idem-1',
      failure_reason: null,
      pin_verified_simulated: false,
      is_demo: true,
      demo_disclaimer: 'DEMO PAYMENT — No real money is transferred.',
      idempotent_replay: false,
      initiated_at: null,
      completed_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      events: [],
    };

    vi.mocked(upiSimulatorApi.initiatePayment).mockResolvedValue(createdPayment);
    vi.mocked(upiSimulatorApi.markPending).mockResolvedValue({
      ...createdPayment,
      status: 'PENDING',
    });
    vi.mocked(upiSimulatorApi.processPayment).mockResolvedValue({
      ...createdPayment,
      status: 'SUCCESSFUL',
      transaction_id: 'tx-ledger-999',
      pin_verified_simulated: true,
    });

    render(<MobileUpiSimulatorPage onNavigate={onNavigate} />);

    await waitFor(() => {
      expect(screen.getByText('Swiggy Demo')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Swiggy Demo'));
    fireEvent.click(screen.getByText('₹250'));
    fireEvent.click(screen.getByRole('button', { name: /Review Demo Payment/i }));

    expect(screen.getByText(/Review Demo Payment/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Proceed to PIN/i }));

    await waitFor(() => {
      expect(screen.getByText(/Simulated UPI Authorization/i)).toBeInTheDocument();
    });

    // Enter 4 simulated demo digits
    fireEvent.click(screen.getByRole('button', { name: '1' }));
    fireEvent.click(screen.getByRole('button', { name: '2' }));
    fireEvent.click(screen.getByRole('button', { name: '3' }));
    fireEvent.click(screen.getByRole('button', { name: '4' }));

    fireEvent.click(screen.getByRole('button', { name: /Confirm Demo Payment/i }));

    await waitFor(
      () => {
        expect(screen.getByText(/Demo Payment SUCCESSFUL/i)).toBeInTheDocument();
        expect(screen.getByText('DEMOUPI-20261129-ABCDE12345')).toBeInTheDocument();
      },
      { timeout: 3000 }
    );
  });
});
