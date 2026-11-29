import { config } from '../lib/config';
import {
  extractApiErrorMessage,
  fetchCsrfToken,
  getCsrfFromCookie,
  isValidCsrfToken,
} from './authApi';
import {
  DemoPayment,
  DemoPaymentListResponse,
  DemoPaymentSession,
  EligibleUpiAccount,
  InitiateDemoPaymentRequest,
  ProcessDemoPaymentRequest,
  SimulatorContextResponse,
} from '../types/upiSimulator';

class UpiSimulatorApiError extends Error {
  status: number;
  data: unknown;

  constructor(message: string, status = 0, data: unknown = null) {
    super(message);
    this.name = 'UpiSimulatorApiError';
    this.status = status;
    this.data = data;
  }
}

async function simRequest<T>(
  endpoint: string,
  options: RequestInit = {},
  sessionToken?: string | null
): Promise<T> {
  const url = `${config.apiBaseUrl}${endpoint}`;
  const method = (options.method || 'GET').toUpperCase();

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    ...(options.headers as Record<string, string>),
  };

  if (sessionToken) {
    headers['X-UPI-Session-Token'] = sessionToken;
  }

  if (['POST', 'PATCH', 'DELETE', 'PUT'].includes(method)) {
    let csrf = getCsrfFromCookie();
    if (!isValidCsrfToken(csrf)) {
      csrf = await fetchCsrfToken(true);
    }
    if (csrf) {
      headers['X-CSRF-Token'] = csrf;
    }
  }

  let response = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (response.status === 403 && ['POST', 'PATCH', 'DELETE', 'PUT'].includes(method)) {
    const cloned = response.clone();
    try {
      const errJson = await cloned.json();
      if (String(errJson?.detail || '').toLowerCase().includes('csrf')) {
        const freshCsrf = await fetchCsrfToken(true);
        if (freshCsrf) {
          headers['X-CSRF-Token'] = freshCsrf;
          response = await fetch(url, { ...options, headers, credentials: 'include' });
        }
      }
    } catch {
      // Ignore parse failures
    }
  }

  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { detail: text };
    }
  }

  if (!response.ok) {
    throw new UpiSimulatorApiError(
      extractApiErrorMessage(data, response.status),
      response.status,
      data
    );
  }

  return data as T;
}

export const upiSimulatorApi = {
  createSession: (payload: {
    selected_account_id?: string | null;
    ttl_seconds?: number;
    single_use?: boolean;
    frontend_origin?: string | null;
  }) =>
    simRequest<DemoPaymentSession>('/api/v1/upi-simulator/sessions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listSessions: () =>
    simRequest<DemoPaymentSession[]>('/api/v1/upi-simulator/sessions'),

  getSession: (sessionId: string, markConnected = false, sessionToken?: string | null) =>
    simRequest<DemoPaymentSession>(
      `/api/v1/upi-simulator/sessions/${sessionId}${markConnected ? '?mark_connected=true' : ''}`,
      {},
      sessionToken
    ),

  revokeSession: (sessionId: string) =>
    simRequest<DemoPaymentSession>(`/api/v1/upi-simulator/sessions/${sessionId}/revoke`, {
      method: 'POST',
    }),

  listEligibleAccounts: (sessionToken?: string | null) =>
    simRequest<EligibleUpiAccount[]>('/api/v1/upi-simulator/accounts', {}, sessionToken),

  getContext: (
    params: { sessionId?: string | null; markConnected?: boolean } = {},
    sessionToken?: string | null
  ) => {
    const qs = new URLSearchParams();
    if (params.sessionId) qs.set('session_id', params.sessionId);
    if (params.markConnected) qs.set('mark_connected', 'true');
    const qStr = qs.toString();
    return simRequest<SimulatorContextResponse>(
      `/api/v1/upi-simulator/context${qStr ? `?${qStr}` : ''}`,
      {},
      sessionToken
    );
  },

  initiatePayment: (
    payload: InitiateDemoPaymentRequest,
    sessionToken?: string | null
  ) =>
    simRequest<DemoPayment>(
      '/api/v1/upi-simulator/payments',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      sessionToken
    ),

  markPending: (paymentId: string, sessionToken?: string | null) =>
    simRequest<DemoPayment>(
      `/api/v1/upi-simulator/payments/${paymentId}/pending`,
      { method: 'POST' },
      sessionToken
    ),

  processPayment: (
    paymentId: string,
    payload: ProcessDemoPaymentRequest,
    sessionToken?: string | null
  ) =>
    simRequest<DemoPayment>(
      `/api/v1/upi-simulator/payments/${paymentId}/process`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      sessionToken
    ),

  cancelPayment: (
    paymentId: string,
    reason?: string | null,
    sessionToken?: string | null
  ) =>
    simRequest<DemoPayment>(
      `/api/v1/upi-simulator/payments/${paymentId}/cancel`,
      {
        method: 'POST',
        body: JSON.stringify({ reason: reason || null }),
      },
      sessionToken
    ),

  getPayment: (paymentId: string, sessionToken?: string | null) =>
    simRequest<DemoPayment>(
      `/api/v1/upi-simulator/payments/${paymentId}`,
      {},
      sessionToken
    ),

  listPayments: (
    params: { sessionId?: string | null; limit?: number } = {},
    sessionToken?: string | null
  ) => {
    const qs = new URLSearchParams();
    if (params.sessionId) qs.set('session_id', params.sessionId);
    if (params.limit) qs.set('limit', String(params.limit));
    const qStr = qs.toString();
    return simRequest<DemoPaymentListResponse>(
      `/api/v1/upi-simulator/payments${qStr ? `?${qStr}` : ''}`,
      {},
      sessionToken
    );
  },

  subscribeSessionEvents: (
    sessionId: string,
    onUpdate: (session: DemoPaymentSession) => void,
    onError?: () => void
  ): (() => void) => {
    if (typeof window === 'undefined' || typeof EventSource === 'undefined') {
      return () => {};
    }
    const url = `${config.apiBaseUrl}/api/v1/upi-simulator/sessions/${sessionId}/events`;
    const es = new EventSource(url, { withCredentials: true });
    es.addEventListener('session_update', (evt) => {
      try {
        const parsed = JSON.parse((evt as MessageEvent).data) as DemoPaymentSession;
        onUpdate(parsed);
      } catch {
        // Ignore malformed frame
      }
    });
    es.onerror = () => {
      if (onError) onError();
    };
    return () => {
      es.close();
    };
  },
};
