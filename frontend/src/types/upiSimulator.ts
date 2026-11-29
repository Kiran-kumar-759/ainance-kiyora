export type DemoPaymentDirection = 'outgoing' | 'incoming';
export type DemoPaymentStatus = 'CREATED' | 'PENDING' | 'SUCCESSFUL' | 'FAILED' | 'CANCELLED';
export type DemoPaymentOutcome = 'SUCCESSFUL' | 'FAILED';
export type DemoSessionStatus = 'active' | 'connected' | 'completed' | 'expired' | 'revoked';

export interface DemoPaymentEvent {
  id: string;
  payment_id: string;
  from_status: string | null;
  to_status: string;
  actor: string;
  note: string | null;
  created_at: string;
}

export interface DemoPayment {
  id: string;
  user_id: string;
  session_id: string | null;
  account_id: string;
  account_name: string | null;
  institution_name: string | null;
  transaction_id: string | null;
  category_id: string | null;
  category_name: string | null;
  direction: DemoPaymentDirection;
  amount: string;
  currency: string;
  merchant_payee: string;
  simulated_upi_id: string;
  description: string | null;
  status: DemoPaymentStatus;
  payment_reference: string;
  idempotency_key: string;
  failure_reason: string | null;
  pin_verified_simulated: boolean;
  is_demo: boolean;
  demo_disclaimer: string;
  idempotent_replay: boolean;
  initiated_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  events: DemoPaymentEvent[];
}

export interface DemoPaymentListResponse {
  items: DemoPayment[];
  total: number;
}

export interface DemoPaymentSession {
  id: string;
  user_id: string;
  status: DemoSessionStatus;
  single_use: boolean;
  selected_account_id: string | null;
  mobile_access_url: string;
  qr_svg: string;
  network_origin: string;
  is_loopback_fallback: boolean;
  expires_at: string;
  mobile_connected_at: string | null;
  completed_at: string | null;
  revoked_at: string | null;
  created_at: string;
  session_token: string | null;
  latest_payment: DemoPayment | null;
  payments: DemoPayment[];
  demo_disclaimer: string;
}

export interface EligibleUpiAccount {
  id: string;
  name: string;
  account_type: string;
  institution_name: string | null;
  account_identifier: string | null;
  currency: string;
  current_balance: string;
  source: string;
  status: string;
}

export interface EligibleUpiCategory {
  id: string;
  name: string;
  category_type: 'income' | 'expense';
  icon: string | null;
  color: string | null;
}

export interface SimulatorContextResponse {
  demo_disclaimer: string;
  user_display_name: string;
  session: DemoPaymentSession | null;
  accounts: EligibleUpiAccount[];
  categories: EligibleUpiCategory[];
  recent_payments: DemoPayment[];
}

export interface InitiateDemoPaymentRequest {
  session_id?: string | null;
  account_id: string;
  direction: DemoPaymentDirection;
  amount: string;
  currency?: string;
  merchant_payee: string;
  simulated_upi_id: string;
  description?: string | null;
  category_id?: string | null;
  idempotency_key: string;
}

export interface ProcessDemoPaymentRequest {
  outcome: DemoPaymentOutcome;
  simulated_pin_confirmed: boolean;
  failure_reason?: string | null;
}
