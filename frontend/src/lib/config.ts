function resolveApiBaseUrl(): string {
  const configured = (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000').trim();
  if (typeof window !== 'undefined' && import.meta.env.MODE !== 'test') {
    const browserHost = window.location.hostname;
    const isBrowserLoopback =
      browserHost === 'localhost' || browserHost === '127.0.0.1' || browserHost === '::1';
    const pointsToLocalApi =
      configured.includes('127.0.0.1') || configured.includes('localhost');
    // Use same-origin Vite /api proxy across localhost, 127.0.0.1, and LAN IPs
    // so SameSite=lax auth & CSRF cookies are never split across hostnames.
    if (pointsToLocalApi && (window.location.port === '5173' || !isBrowserLoopback)) {
      return '';
    }
  }
  return configured;
}

export const config = {
  apiBaseUrl: resolveApiBaseUrl(),
  appTitle: import.meta.env.VITE_APP_TITLE || 'AI Personal Finance Manager',
  version: '0.1.0',
  phase: 'Phase 0 — Product Foundation + Functional Demo UI',
  country: 'India',
  currency: 'INR',
  currencySymbol: '₹',
};
