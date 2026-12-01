import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { AuthProvider, useAuth } from '../context/AuthContext';
import { AppShell } from '../layouts/AppShell';
import { useSystemStatus } from '../hooks/useSystemStatus';
import { ToastProvider } from '../components/ui/ToastProvider';
import { SkeletonCard } from '../components/ui/Primitives';
import {
  VIEW_DOCUMENT_TITLES,
  getViewFromLocation,
  syncBrowserUrl,
} from '../lib/routes';
import { LandingPage } from '../pages/landing/LandingPage';
import { AuthPortalPage } from '../pages/auth/AuthPortalPage';
import { ForgotPasswordPage } from '../pages/auth/ForgotPasswordPage';
import { ResetPasswordPage } from '../pages/auth/ResetPasswordPage';
import { VerifyEmailPage } from '../pages/auth/VerifyEmailPage';
import { SecurityPinCard } from '../components/security/SecurityPinCard';
import { PinRecoveryModal } from '../components/security/PinRecoveryModal';
import { registerSensitiveReauthRequester } from '../lib/pinSecurityBridge';
import { authApi } from '../services/authApi';
import { TransactionNavigationFilters } from '../types/analytics';
import { PinLength } from '../types/pin';
import { upiSimulatorApi } from '../services/upiSimulatorApi';

// Lazy-load rich workspace modules so initial public bundle stays lean
const DashboardPage = lazy(() =>
  import('../pages/finance/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const OnboardingWizard = lazy(() =>
  import('../pages/onboarding/OnboardingWizard').then((m) => ({ default: m.OnboardingWizard }))
);
const ProfilePage = lazy(() =>
  import('../pages/profile/ProfilePage').then((m) => ({ default: m.ProfilePage }))
);
const PreferencesPage = lazy(() =>
  import('../pages/settings/PreferencesPage').then((m) => ({ default: m.PreferencesPage }))
);
const SessionsPage = lazy(() =>
  import('../pages/settings/SessionsPage').then((m) => ({ default: m.SessionsPage }))
);
const AccountsPage = lazy(() =>
  import('../pages/finance/AccountsPage').then((m) => ({ default: m.AccountsPage }))
);
const TransactionsPage = lazy(() =>
  import('../pages/finance/TransactionsPage').then((m) => ({ default: m.TransactionsPage }))
);
const TransfersPage = lazy(() =>
  import('../pages/finance/TransfersPage').then((m) => ({ default: m.TransfersPage }))
);
const BankingPage = lazy(() =>
  import('../pages/banking/BankingPage').then((m) => ({ default: m.BankingPage }))
);
const ImportsPage = lazy(() =>
  import('../pages/imports/ImportsPage').then((m) => ({ default: m.ImportsPage }))
);
const AnalyticsPage = lazy(() =>
  import('../pages/analytics/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage }))
);
const ReportsPage = lazy(() =>
  import('../pages/reports/ReportsPage').then((m) => ({ default: m.ReportsPage }))
);
const BillsPage = lazy(() =>
  import('../pages/bills/BillsPage').then((m) => ({ default: m.BillsPage }))
);
const SubscriptionsPage = lazy(() =>
  import('../pages/subscriptions/SubscriptionsPage').then((m) => ({ default: m.SubscriptionsPage }))
);
const LoansPage = lazy(() =>
  import('../pages/loans/LoansPage').then((m) => ({ default: m.LoansPage }))
);
const RemindersPage = lazy(() =>
  import('../pages/reminders/RemindersPage').then((m) => ({ default: m.RemindersPage }))
);
const DocumentsPage = lazy(() =>
  import('../pages/documents/DocumentsPage').then((m) => ({ default: m.DocumentsPage }))
);
const IntegrationsPage = lazy(() =>
  import('../pages/integrations/IntegrationsPage').then((m) => ({ default: m.IntegrationsPage }))
);
const IntelligencePage = lazy(() =>
  import('../pages/intelligence/IntelligencePage').then((m) => ({ default: m.IntelligencePage }))
);
const ForecastingPage = lazy(() =>
  import('../pages/forecasting/ForecastingPage').then((m) => ({ default: m.ForecastingPage }))
);
const AssistantPage = lazy(() =>
  import('../pages/assistant/AssistantPage').then((m) => ({ default: m.AssistantPage }))
);
const SettingsPage = lazy(() =>
  import('../pages/settings/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);
const BudgetsPage = lazy(() =>
  import('../pages/budgets/BudgetsPage').then((m) => ({ default: m.BudgetsPage }))
);
const GoalsPage = lazy(() =>
  import('../pages/goals/GoalsPage').then((m) => ({ default: m.GoalsPage }))
);
const InsurancePage = lazy(() =>
  import('../pages/insurance/InsurancePage').then((m) => ({ default: m.InsurancePage }))
);
const DesktopMobileUpiPanel = lazy(() =>
  import('../components/upi/DesktopMobileUpiPanel').then((m) => ({
    default: m.DesktopMobileUpiPanel,
  }))
);
const MobileUpiSimulatorPage = lazy(() =>
  import('../pages/upi/MobileUpiSimulatorPage').then((m) => ({
    default: m.MobileUpiSimulatorPage,
  }))
);

const PROTECTED_VIEWS = new Set([
  'dashboard',
  'accounts',
  'transactions',
  'transfers',
  'banking',
  'mobile-upi',
  'budgets',
  'goals',
  'imports',
  'analytics',
  'reports',
  'bills',
  'subscriptions',
  'loans',
  'insurance',
  'reminders',
  'documents',
  'integrations',
  'intelligence',
  'forecasting',
  'assistant',
  'profile',
  'preferences',
  'sessions',
  'settings',
  'onboarding',
  'pin-setup',
]);

const PUBLIC_STANDALONE_VIEWS = new Set([
  'foundation',
  'login',
  'register',
  'forgot-password',
  'reset-password',
  'verify-email',
  'upi-simulator',
]);

const ViewLoader: React.FC = () => (
  <div className="space-y-4 py-2">
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      <SkeletonCard rows={2} />
      <SkeletonCard rows={2} />
      <SkeletonCard rows={2} />
      <SkeletonCard rows={2} />
    </div>
    <SkeletonCard rows={4} />
  </div>
);

const AppContent: React.FC = () => {
  const {
    health,
    readiness,
    platform,
    isLoading: statusLoading,
    error: statusError,
    backendReachable,
    databaseReady,
    refresh,
  } = useSystemStatus();

  const {
    user,
    preferences,
    pinStatus,
    isPinLocked,
    isAuthenticated,
    isLoading: authLoading,
    logout,
    setupPin,
    verifyPin,
    refreshPinStatus,
  } = useAuth();
  const initialRoute = useRef(getViewFromLocation());
  const [currentView, setCurrentView] = useState<string>(initialRoute.current.view);
  const [tokenParam, setTokenParam] = useState<string>(initialRoute.current.token);
  const [txFilters, setTxFilters] = useState<TransactionNavigationFilters | null>(
    initialRoute.current.txFilters
  );
  const [pendingProtectedView, setPendingProtectedView] = useState<string | null>(() =>
    PROTECTED_VIEWS.has(initialRoute.current.view) ? initialRoute.current.view : null
  );
  const [forgotPinOpen, setForgotPinOpen] = useState<boolean>(false);
  const [reauthResolveRef, setReauthResolveRef] = useState<{
    resolve: (token: string | null) => void;
  } | null>(null);
  const pendingReauthTokenRef = useRef<string | null>(null);
  const didAutoRedirectOnAuthRef = useRef(false);

  useEffect(() => {
    registerSensitiveReauthRequester(
      () =>
        new Promise<string | null>((resolve) => {
          pendingReauthTokenRef.current = null;
          setReauthResolveRef({ resolve });
        })
    );
    return () => registerSensitiveReauthRequester(null);
  }, []);

  const navigateWithUrl = (
    view: string,
    options: { replace?: boolean; nextTxFilters?: TransactionNavigationFilters | null } = {}
  ) => {
    const resolvedFilters =
      view === 'transactions' ? options.nextTxFilters ?? null : null;
    if (view === 'transactions') {
      setTxFilters(resolvedFilters);
    }
    setCurrentView(view);
    syncBrowserUrl(view, {
      replace: options.replace,
      txFilters: resolvedFilters,
    });
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  // Keep browser document title aligned with active view
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = VIEW_DOCUMENT_TITLES[currentView] || 'FinSight AI';
    }
  }, [currentView]);

  // Listen to browser Back / Forward buttons cleanly
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      const next = getViewFromLocation();
      setTokenParam(next.token);
      setTxFilters(next.txFilters);
      setCurrentView(next.view);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // When authenticated on login/register/root initial load, steer to requested view or onboarding/dashboard
  useEffect(() => {
    if (!isAuthenticated) {
      didAutoRedirectOnAuthRef.current = false;
      return;
    }
    const onAuthEntry =
      currentView === 'login' ||
      currentView === 'register' ||
      (currentView === 'foundation' && !didAutoRedirectOnAuthRef.current);

    if (onAuthEntry) {
      didAutoRedirectOnAuthRef.current = true;
      if (user && user.onboarding_completed === false) {
        navigateWithUrl('onboarding', { replace: true });
      } else if (pinStatus?.pin_setup_required) {
        navigateWithUrl('pin-setup', { replace: true });
      } else if (pendingProtectedView) {
        const dest = pendingProtectedView;
        setPendingProtectedView(null);
        navigateWithUrl(dest, { replace: true });
      } else {
        const landing = preferences?.notification_preferences?.default_landing_view || 'dashboard';
        navigateWithUrl(String(landing), { replace: true });
      }
    }
  }, [isAuthenticated, currentView, preferences, user, pinStatus?.pin_setup_required, pendingProtectedView]);

  // Enforce authentication, onboarding, and PIN setup gates on protected workspace routes
  useEffect(() => {
    if (authLoading) return;
    if (!isAuthenticated && PROTECTED_VIEWS.has(currentView)) {
      setPendingProtectedView(currentView);
      navigateWithUrl('login', { replace: true });
      return;
    }
    const onboardingAllowedViews = new Set([
      'onboarding',
      'verify-email',
      'profile',
      'preferences',
      'sessions',
      'foundation',
    ]);
    if (
      isAuthenticated &&
      user &&
      user.onboarding_completed === false &&
      PROTECTED_VIEWS.has(currentView) &&
      !onboardingAllowedViews.has(currentView)
    ) {
      navigateWithUrl('onboarding', { replace: true });
      return;
    }
    if (
      isAuthenticated &&
      user?.onboarding_completed &&
      pinStatus?.pin_setup_required &&
      PROTECTED_VIEWS.has(currentView) &&
      currentView !== 'pin-setup' &&
      currentView !== 'onboarding'
    ) {
      navigateWithUrl('pin-setup', { replace: true });
      return;
    }
  }, [
    authLoading,
    isAuthenticated,
    user,
    pinStatus?.pin_setup_required,
    preferences,
    currentView,
  ]);

  const handleNavigate = (view: string, nextTxFilters?: TransactionNavigationFilters) => {
    didAutoRedirectOnAuthRef.current = true;
    navigateWithUrl(view, { nextTxFilters: nextTxFilters || null });
  };

  // Real-time desktop synchronization when mobile demo UPI payments complete from a phone
  const lastSeenSuccessRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      !isAuthenticated ||
      isPinLocked ||
      import.meta.env.MODE === 'test' ||
      currentView === 'upi-simulator' ||
      currentView === 'pin-setup' ||
      currentView === 'login'
    ) {
      return;
    }

    let cancelled = false;
    const syncLatestPayment = async (emitEvent: boolean) => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        const res = await upiSimulatorApi.listPayments({ limit: 5 });
        if (cancelled) return;
        const latestSuccess = res.items.find((p) => p.status === 'SUCCESSFUL');
        if (latestSuccess) {
          if (emitEvent && lastSeenSuccessRef.current !== null && lastSeenSuccessRef.current !== latestSuccess.id) {
            window.dispatchEvent(
              new CustomEvent('fs:ledger-updated', {
                detail: { source: 'mobile_upi_simulator', payment: latestSuccess },
              })
            );
            window.dispatchEvent(new Event('fs:notifications-changed'));
          }
          lastSeenSuccessRef.current = latestSuccess.id;
        } else if (lastSeenSuccessRef.current === null) {
          lastSeenSuccessRef.current = '';
        }
      } catch {
        // Non-blocking background sync
      }
    };

    void syncLatestPayment(false);
    const timer = window.setInterval(() => {
      void syncLatestPayment(true);
    }, 5000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [isAuthenticated, currentView]);

  const renderContent = () => {
    switch (currentView) {
      case 'dashboard':
        return <DashboardPage onNavigate={handleNavigate} userName={user?.full_name} />;
      case 'accounts':
        return <AccountsPage onNavigate={handleNavigate} />;
      case 'transactions':
        return <TransactionsPage onNavigate={handleNavigate} initialFilters={txFilters} />;
      case 'transfers':
        return <TransfersPage onNavigate={handleNavigate} />;
      case 'banking':
        return <BankingPage onNavigate={handleNavigate} />;
      case 'mobile-upi':
        return <DesktopMobileUpiPanel onNavigate={handleNavigate} />;
      case 'upi-simulator':
        return <MobileUpiSimulatorPage onNavigate={handleNavigate} />;
      case 'budgets':
        return <BudgetsPage onNavigate={handleNavigate} />;
      case 'goals':
        return <GoalsPage />;
      case 'imports':
        return <ImportsPage onNavigate={handleNavigate} />;
      case 'analytics':
        return <AnalyticsPage onNavigate={handleNavigate} />;
      case 'reports':
        return <ReportsPage onNavigate={handleNavigate} />;
      case 'bills':
        return <BillsPage onNavigate={handleNavigate} />;
      case 'subscriptions':
        return <SubscriptionsPage onNavigate={handleNavigate} />;
      case 'loans':
        return <LoansPage onNavigate={handleNavigate} />;
      case 'insurance':
        return <InsurancePage />;
      case 'reminders':
        return <RemindersPage onNavigate={handleNavigate} />;
      case 'documents':
        return <DocumentsPage onNavigate={handleNavigate} />;
      case 'integrations':
        return <IntegrationsPage onNavigate={handleNavigate} />;
      case 'intelligence':
        return <IntelligencePage onNavigate={handleNavigate} />;
      case 'forecasting':
        return <ForecastingPage onNavigate={handleNavigate} />;
      case 'assistant':
        return (
          <AssistantPage
            onNavigate={handleNavigate}
            userName={user?.full_name}
            userEmail={user?.email}
            onLogout={async () => {
              await logout();
              handleNavigate('login');
            }}
          />
        );
      case 'settings':
        return <SettingsPage onNavigate={handleNavigate} />;
      case 'login':
      case 'register':
        return (
          <AuthPortalPage
            mode={currentView === 'register' ? 'register' : 'login'}
            onNavigate={handleNavigate}
            onSuccess={(loggedInUser) => {
              const targetUser = loggedInUser ?? user;
              if (targetUser && targetUser.onboarding_completed === false) {
                handleNavigate('onboarding');
              } else if (pendingProtectedView) {
                const dest = pendingProtectedView;
                setPendingProtectedView(null);
                handleNavigate(dest);
              } else {
                const landing =
                  preferences?.notification_preferences?.default_landing_view || 'dashboard';
                handleNavigate(String(landing));
              }
            }}
          />
        );
      case 'forgot-password':
        return <ForgotPasswordPage onNavigate={handleNavigate} />;
      case 'reset-password':
        return <ResetPasswordPage token={tokenParam} onNavigate={handleNavigate} />;
      case 'verify-email':
        return <VerifyEmailPage token={tokenParam} onNavigate={handleNavigate} />;
      case 'pin-setup':
        return (
          <SecurityPinCard
            flow="setup"
            username={user?.full_name || 'User'}
            initialLength={6}
            allowLengthSwitch
            onSavePin={async (pin, len) => {
              await setupPin(pin, pin, len);
            }}
            onSignOut={async () => {
              await logout();
              handleNavigate('login');
            }}
            onComplete={() => {
              const landing =
                preferences?.notification_preferences?.default_landing_view || 'dashboard';
              handleNavigate(String(landing));
            }}
          />
        );
      case 'onboarding':
        return (
          <OnboardingWizard
            onNavigate={handleNavigate}
            onComplete={(nextView?: string) => {
              if (!user?.pin_enabled && !pinStatus?.pin_enabled) {
                handleNavigate('pin-setup');
                return;
              }
              handleNavigate(nextView || 'dashboard');
            }}
          />
        );
      case 'profile':
        return <ProfilePage onNavigate={handleNavigate} />;
      case 'preferences':
        return <PreferencesPage onNavigate={handleNavigate} />;
      case 'sessions':
        return <SessionsPage onNavigate={handleNavigate} />;
      case 'foundation':
      default:
        return (
          <LandingPage
            health={health}
            readiness={readiness}
            platform={platform}
            isLoading={statusLoading}
            error={statusError}
            onRefresh={refresh}
            onNavigate={handleNavigate}
            isAuthenticated={isAuthenticated}
          />
        );
    }
  };

  // Server-enforced Security PIN Unlock gate (prevents protected views & data rendering while locked)
  const pinLockExemptView =
    currentView === 'foundation' ||
    currentView === 'upi-simulator' ||
    currentView === 'pin-setup' ||
    currentView === 'forgot-password' ||
    currentView === 'reset-password' ||
    currentView === 'verify-email';

  if (isAuthenticated && user && isPinLocked && !pinLockExemptView) {
    const activePinLen: PinLength = pinStatus?.pin_length === 4 ? 4 : 6;
    return (
      <>
        <SecurityPinCard
          flow="unlock"
          username={user.full_name || user.email}
          initialLength={activePinLen}
          initialRetryAfterSeconds={pinStatus?.retry_after_seconds ?? null}
          onVerifyPin={verifyPin}
          onForgotPin={() => setForgotPinOpen(true)}
          onSignOut={async () => {
            await logout();
            handleNavigate('login');
          }}
        />
        <PinRecoveryModal
          isOpen={forgotPinOpen}
          userEmail={user.email}
          initialPinLength={activePinLen}
          onClose={() => setForgotPinOpen(false)}
          onRecovered={async () => {
            setForgotPinOpen(false);
            await refreshPinStatus();
          }}
        />
      </>
    );
  }

  // Full-bleed Landing, Auth, PIN Setup, and Mobile UPI Simulator views without AppShell chrome
  if (PUBLIC_STANDALONE_VIEWS.has(currentView) || currentView === 'pin-setup') {
    return (
      <div className="min-h-screen bg-[#050805]">
        <Suspense fallback={<ViewLoader />}>{renderContent()}</Suspense>
      </div>
    );
  }

  return (
    <>
      <AppShell
        backendReachable={backendReachable}
        databaseReady={databaseReady}
        isLoading={statusLoading || authLoading}
        onRefresh={refresh}
        currentView={currentView}
        onNavigate={handleNavigate}
      >
        <Suspense fallback={<ViewLoader />}>{renderContent()}</Suspense>
      </AppShell>

      {reauthResolveRef && user && (
        <div
          className="fixed inset-0 z-[100]"
          role="dialog"
          aria-modal="true"
          aria-label="Security PIN confirmation"
        >
          <SecurityPinCard
            flow="reauth"
            isOverlay
            username={user.full_name || user.email}
            initialLength={pinStatus?.pin_length === 4 ? 4 : 6}
            customHeading="Confirm Security PIN"
            customSubtitle="Enter your PIN to authorize this sensitive operation."
            onVerifyPin={async (pin) => {
              try {
                const res = await authApi.reauthSensitiveAction(pin);
                pendingReauthTokenRef.current = res.reauth_token;
                return { ok: true, message: 'PIN verified.' };
              } catch (err: unknown) {
                return {
                  ok: false,
                  message:
                    err instanceof Error ? err.message : 'Incorrect PIN. Please try again.',
                };
              }
            }}
            onComplete={() => {
              const resolver = reauthResolveRef.resolve;
              const token = pendingReauthTokenRef.current;
              pendingReauthTokenRef.current = null;
              setReauthResolveRef(null);
              resolver(token);
            }}
            onCancel={() => {
              const resolver = reauthResolveRef.resolve;
              pendingReauthTokenRef.current = null;
              setReauthResolveRef(null);
              resolver(null);
            }}
          />
        </div>
      )}
    </>
  );
};

export const App: React.FC = () => {
  return (
    <ToastProvider>
      <AuthProvider>
        <AppContent />
      </AuthProvider>
    </ToastProvider>
  );
};

export default App;
