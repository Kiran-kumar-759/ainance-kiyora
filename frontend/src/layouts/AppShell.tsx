import React, { useEffect, useState } from 'react';
import {
  ArrowRightLeft,
  BarChart3,
  Bell,
  BellRing,
  Bot,
  CalendarDays,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Database,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Globe,
  Home,
  Landmark,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  PieChart,
  Plug,
  Receipt,
  RefreshCw,
  Search,
  Server,
  Settings,
  Shield,
  ShieldCheck,
  Sliders,
  Smartphone,
  Sparkles,
  Target,
  Trash2,
  TrendingUp,
  User as UserIcon,
  UserPlus,
  Wallet,
} from 'lucide-react';
import { FinSightLogoMark } from '../components/ui/Primitives';
import { useAuth } from '../context/AuthContext';
import { billsApi } from '../services/billsApi';
import { TransactionNavigationFilters } from '../types/analytics';
import { AppNotification } from '../types/bills';

interface AppShellProps {
  children: React.ReactNode;
  backendReachable: boolean;
  databaseReady: boolean;
  isLoading: boolean;
  onRefresh: () => void;
  currentView: string;
  onNavigate: (view: string, txFilters?: TransactionNavigationFilters) => void;
}

interface NavItem {
  name: string;
  icon: React.ElementType;
  view: string;
  active?: boolean;
}

interface NavSection {
  title: string;
  items: NavItem[];
}

const VIEW_TITLES: Record<string, { title: string; subtitle: string }> = {
  dashboard: { title: 'Overview', subtitle: 'Balances, cashflow, upcoming commitments & AI highlights' },
  analytics: { title: 'Spending Analytics', subtitle: 'Cashflow trends, category deep-dives & period comparisons' },
  reports: { title: 'Financial Reports', subtitle: 'Statements, monthly summaries & CSV exports' },
  accounts: { title: 'Accounts & Cards', subtitle: 'Bank balances, credit limits, wallets & investments' },
  transactions: { title: 'Transactions Ledger', subtitle: 'Filterable income, expense & recurring ledger' },
  transfers: { title: 'Internal Transfers', subtitle: 'Zero-sum fund movements across your accounts' },
  imports: { title: 'Bank Statement Imports', subtitle: 'CSV & XLSX column mapping, deduplication & commit' },
  banking: { title: 'Bank Connections', subtitle: 'Connected bank feeds & sync audit history' },
  'mobile-upi': { title: 'Pay from Mobile (Demo)', subtitle: 'QR-linked mobile UPI payment simulator & live ledger sync' },
  budgets: { title: 'Budgets', subtitle: 'Monthly spending limits tracked against your real transactions' },
  goals: { title: 'Savings Goals', subtitle: 'Targets, monthly savings pace & contribution history' },
  bills: { title: 'Bills & Utilities', subtitle: 'Scheduled obligations, partial payments & recurring templates' },
  subscriptions: { title: 'OTT & Subscriptions', subtitle: 'Recurring plans, paid months tracker & renewal hygiene' },
  loans: { title: 'Loans & EMIs', subtitle: 'Amortization schedules, rate revisions & prepayments' },
  insurance: { title: 'Insurance', subtitle: 'Health, life & vehicle policies, premiums & renewals' },
  reminders: { title: 'Reminders & Notifications', subtitle: 'Commitment alerts, dispatch logs & SMTP email status' },
  intelligence: { title: 'AI Expense Intelligence', subtitle: 'Anomaly detection, recurring discovery & ML rules' },
  forecasting: { title: 'Cashflow Forecasting', subtitle: 'Multi-horizon projections, stress scenarios & backtests' },
  assistant: { title: 'AI Finance Assistant', subtitle: 'Grounded ledger RAG, web research & voice actions' },
  documents: { title: 'Documents & Email Imports', subtitle: 'OCR receipt review, vault & Gmail bill ingestion' },
  integrations: { title: 'Integrations Center', subtitle: 'Gmail, SMTP delivery, Groq AI, web search & OCR status' },
  settings: { title: 'Workspace Settings', subtitle: 'Profile, security, regional preferences, AI & brand controls' },
  profile: { title: 'My Profile', subtitle: 'Identity & account details' },
  preferences: { title: 'Regional Preferences', subtitle: 'Currency (INR), timezone & notification channels' },
  sessions: { title: 'Active Sessions', subtitle: 'Device sessions & security controls' },
  onboarding: { title: 'Setup & Onboarding', subtitle: 'Configure your personal finance workspace' },
  foundation: { title: 'Platform Overview & Status', subtitle: 'Live backend readiness & product architecture' },
};

const DASHBOARD_TABS = [
  { id: 'top', label: 'Overview', targetView: 'dashboard' },
  { id: 'sec-tx', label: 'Transactions', targetView: 'transactions' },
  { id: 'sec-exp', label: 'All Expenses', targetView: 'analytics' },
  { id: 'sec-up', label: 'Upcoming payments', targetView: 'bills' },
  { id: 'sec-goals', label: 'Savings goals', targetView: 'goals' },
];

export const AppShell: React.FC<AppShellProps> = ({
  children,
  backendReachable,
  databaseReady,
  isLoading,
  onRefresh,
  currentView,
  onNavigate,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem('fs-side') === 'c';
    } catch {
      return false;
    }
  });
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [quickSearch, setQuickSearch] = useState('');
  const [activeDashTab, setActiveDashTab] = useState('top');
  const [tooltip, setTooltip] = useState<{ label: string; x: number; y: number; side: boolean } | null>(null);
  const { user, preferences, isAuthenticated, isPinLocked, pinStatus, lockApp, logout } = useAuth();
  const compactSidebar = Boolean(preferences?.notification_preferences?.compact_sidebar);
  const onboardingLocked = Boolean(isAuthenticated && user && user.onboarding_completed === false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState<number>(0);

  const showTooltip = (el: HTMLElement, label: string, isSide = true) => {
    const r = el.getBoundingClientRect();
    setTooltip({
      label,
      x: isSide ? r.right + 10 : r.left + r.width / 2,
      y: isSide ? r.top + r.height / 2 : r.bottom + 8,
      side: isSide,
    });
  };
  const hideTooltip = () => setTooltip(null);

  const loadNotifications = async () => {
    if (!isAuthenticated || isPinLocked) {
      setNotifications([]);
      setUnreadCount(0);
      return;
    }
    try {
      const res = await billsApi.listNotifications(false);
      setNotifications(Array.isArray(res?.items) ? res.items : []);
      setUnreadCount(typeof res?.unread_count === 'number' ? res.unread_count : 0);
    } catch {
      // Non-fatal in shell header
    }
  };

  useEffect(() => {
    void loadNotifications();
    const onNotifChanged = () => {
      void loadNotifications();
    };
    window.addEventListener('fs:notifications-changed', onNotifChanged);
    return () => {
      window.removeEventListener('fs:notifications-changed', onNotifChanged);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, currentView]);

  const toggleSidebarCollapse = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('fs-side', next ? 'c' : '');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const handleMarkNotificationRead = async (notificationId: string) => {
    try {
      await billsApi.markNotificationRead(notificationId);
      setNotifications((prev) =>
        prev.map((n) => (n.id === notificationId ? { ...n, is_read: true } : n))
      );
      setUnreadCount((prev) => Math.max(0, prev - 1));
      window.dispatchEvent(new Event('fs:notifications-changed'));
    } catch {
      // ignore
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await billsApi.markAllNotificationsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
      setUnreadCount(0);
      window.dispatchEvent(new Event('fs:notifications-changed'));
    } catch {
      // ignore
    }
  };

  const handleClearNotifications = async () => {
    try {
      await billsApi.clearNotifications?.();
    } catch {
      // ignore offline/mock
    }
    setNotifications([]);
    setUnreadCount(0);
    window.dispatchEvent(new Event('fs:notifications-changed'));
  };

  const handleLogout = async () => {
    setUserMenuOpen(false);
    await logout();
    onNavigate('login');
  };

  const navigationSections: NavSection[] = [
    {
      title: 'OVERVIEW',
      items: [
        { name: 'Dashboard', icon: LayoutDashboard, view: 'dashboard', active: currentView === 'dashboard' },
        { name: 'Analytics', icon: BarChart3, view: 'analytics', active: currentView === 'analytics' },
        { name: 'Reports', icon: FileText, view: 'reports', active: currentView === 'reports' },
      ],
    },
    {
      title: 'MONEY MANAGEMENT',
      items: [
        { name: 'Accounts', icon: Wallet, view: 'accounts', active: currentView === 'accounts' },
        { name: 'Transactions', icon: Receipt, view: 'transactions', active: currentView === 'transactions' },
        { name: 'Transfers', icon: ArrowRightLeft, view: 'transfers', active: currentView === 'transfers' },
        { name: 'Imports', icon: FileSpreadsheet, view: 'imports', active: currentView === 'imports' },
        { name: 'Bank Connections', icon: Landmark, view: 'banking', active: currentView === 'banking' },
        { name: 'Mobile UPI (Demo)', icon: Smartphone, view: 'mobile-upi', active: currentView === 'mobile-upi' },
        { name: 'Budgets', icon: PieChart, view: 'budgets', active: currentView === 'budgets' },
        { name: 'Savings Goals', icon: Target, view: 'goals', active: currentView === 'goals' },
      ],
    },
    {
      title: 'BILLS AND COMMITMENTS',
      items: [
        { name: 'Bills', icon: CalendarDays, view: 'bills', active: currentView === 'bills' },
        { name: 'Subscriptions', icon: CreditCard, view: 'subscriptions', active: currentView === 'subscriptions' },
        { name: 'Loans & EMIs', icon: Landmark, view: 'loans', active: currentView === 'loans' },
        { name: 'Insurance', icon: Shield, view: 'insurance', active: currentView === 'insurance' },
        { name: 'Reminders & Notifications', icon: BellRing, view: 'reminders', active: currentView === 'reminders' },
      ],
    },
    {
      title: 'INTELLIGENCE',
      items: [
        { name: 'AI Insights', icon: Sparkles, view: 'intelligence', active: currentView === 'intelligence' },
        { name: 'Forecasting', icon: TrendingUp, view: 'forecasting', active: currentView === 'forecasting' },
        { name: 'AI Assistant', icon: Bot, view: 'assistant', active: currentView === 'assistant' },
      ],
    },
    {
      title: 'DOCUMENTS AND AUTOMATION',
      items: [
        { name: 'Documents', icon: FolderOpen, view: 'documents', active: currentView === 'documents' },
        { name: 'Integrations', icon: Plug, view: 'integrations', active: currentView === 'integrations' },
      ],
    },
    {
      title: 'PREFERENCES',
      items: [
        { name: 'Settings', icon: Settings, view: 'settings', active: currentView === 'settings' },
        ...(isAuthenticated
          ? [
              { name: 'Profile', icon: UserIcon, view: 'profile', active: currentView === 'profile' },
              { name: 'Onboarding Wizard', icon: Sparkles, view: 'onboarding', active: currentView === 'onboarding' },
            ]
          : []),
      ],
    },
  ];

  const handleNavClick = (view: string) => {
    onNavigate(view);
    setMobileMenuOpen(false);
    setUserMenuOpen(false);
  };

  const handleDashTabClick = (tab: (typeof DASHBOARD_TABS)[number]) => {
    setActiveDashTab(tab.id);
    if (currentView === 'dashboard') {
      const targetEl = typeof document !== 'undefined' ? document.getElementById(tab.id) : null;
      if (targetEl && typeof targetEl.scrollIntoView === 'function') {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
    }
    onNavigate(tab.targetView);
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const term = quickSearch.trim();
    if (!term) return;
    onNavigate('transactions');
  };

  const viewMeta = VIEW_TITLES[currentView] || {
    title: 'FinSight AI Workspace',
    subtitle: 'Personal Finance Manager — India',
  };

  const initials = (user?.full_name || user?.email || 'FS')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

  const renderSidebarContent = (collapsed: boolean) => (
    <div className="flex flex-col h-full bg-[#0D1210] text-[#A0AAA4] border border-white/[0.08] rounded-[18px] overflow-hidden">
      <div className="fs-side-scroll flex-1 overflow-y-auto px-3 py-3 space-y-4">
        {navigationSections.map((section) => (
          <div key={section.title}>
            {!collapsed && (
              <p className="px-2.5 mb-1.5 mt-1 text-[10.5px] font-medium uppercase tracking-[0.1em] text-[#68736C] whitespace-nowrap">
                {section.title}
              </p>
            )}
            <ul className="space-y-0.5">
              {section.items.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.view}>
                    <button
                      type="button"
                      onClick={() => handleNavClick(item.view)}
                      aria-label={item.name}
                      onMouseEnter={(e) => collapsed && showTooltip(e.currentTarget, item.name, true)}
                      onFocus={(e) => collapsed && showTooltip(e.currentTarget, item.name, true)}
                      onMouseLeave={hideTooltip}
                      onBlur={hideTooltip}
                      className={`fs-nav-btn w-full flex items-center text-left ${
                        collapsed ? 'justify-center px-0 h-10' : 'gap-3 px-3'
                      } ${compactSidebar ? 'h-9' : 'h-10'} rounded-[12px] text-[14px] font-normal whitespace-nowrap transition-all duration-150 ${
                        item.active
                          ? 'bg-gradient-to-br from-[#8BEE42]/[0.16] to-[#36D98A]/[0.06] text-[#8BEE42] border border-[#8BEE42]/[0.22]'
                          : 'bg-transparent text-[#A0AAA4] hover:bg-white/[0.05] hover:text-[#F5F7F5] border border-transparent'
                      }`}
                    >
                      <Icon
                        className={`w-[18px] h-[18px] shrink-0 transition-transform ${
                          item.active ? 'text-[#8BEE42]' : 'text-[#A0AAA4]'
                        }`}
                      />
                      {!collapsed && <span className="truncate flex-1 text-left">{item.name}</span>}
                      {item.view === 'reminders' && unreadCount > 0 && (
                        <span
                          aria-label={`${unreadCount} unread notifications`}
                          className={
                            collapsed
                              ? 'w-2 h-2 rounded-full bg-[#8BEE42] shrink-0'
                              : 'ml-auto min-w-[18px] h-[18px] px-1.5 rounded-full bg-[#8BEE42] text-[#06130a] text-[10px] font-semibold grid place-items-center shrink-0'
                          }
                        >
                          {collapsed ? '' : unreadCount}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>

      {/* Bottom Foundation Link, Health & Collapse */}
      <div className="p-2.5 border-t border-white/[0.08] space-y-2 shrink-0 bg-[#0A0E0C]">
        {!collapsed ? (
          <>
            <button
              type="button"
              onClick={() => handleNavClick('foundation')}
              className="w-full flex items-center justify-between px-2.5 py-2 rounded-[10px] text-[11px] font-medium text-[#A0AAA4] hover:bg-white/[0.05] hover:text-[#F5F7F5] transition-colors"
            >
              <span className="flex items-center gap-2">
                <Home className="w-3.5 h-3.5 text-[#8BEE42]" />
                <span>Public Overview &amp; Status</span>
              </span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            <div className="flex items-center justify-between px-2.5 py-1.5 rounded-[10px] bg-[#111916] border border-white/[0.08] text-[11px]">
              <span className="flex items-center gap-1.5 text-[#A0AAA4]">
                <span
                  className={`w-2 h-2 rounded-full ${
                    backendReachable && databaseReady
                      ? 'bg-[#36D98A]'
                      : backendReachable
                      ? 'bg-[#f5c36b]'
                      : 'bg-[#FF7A7A]'
                  }`}
                />
                <span>API &amp; PostgreSQL</span>
              </span>
              <span className="font-semibold text-[#F5F7F5]">
                {backendReachable && databaseReady
                  ? 'Healthy'
                  : backendReachable
                  ? 'Degraded'
                  : 'Offline'}
              </span>
            </div>
          </>
        ) : (
          <button
            type="button"
            onClick={() => handleNavClick('foundation')}
            aria-label="Public Overview & Status"
            onMouseEnter={(e) => showTooltip(e.currentTarget, 'Public Overview & Status', true)}
            onFocus={(e) => showTooltip(e.currentTarget, 'Public Overview & Status', true)}
            onMouseLeave={hideTooltip}
            onBlur={hideTooltip}
            className="fs-nav-btn w-full flex justify-center py-2 rounded-lg text-[#A0AAA4] hover:bg-white/[0.05] hover:text-[#F5F7F5]"
          >
            <ShieldCheck className="w-4 h-4 text-[#8BEE42]" />
          </button>
        )}

        <button
          type="button"
          onClick={toggleSidebarCollapse}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className={`hidden lg:flex w-full items-center ${
            collapsed ? 'justify-center' : 'gap-2.5 px-3'
          } h-9 rounded-[10px] text-xs text-[#68736C] hover:text-[#F5F7F5] hover:bg-white/[0.05] transition-colors`}
        >
          {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          {!collapsed && <span>Collapse</span>}
        </button>

        {!isAuthenticated && !collapsed && (
          <div className="grid grid-cols-2 gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => handleNavClick('login')}
              className="flex items-center justify-center gap-1 py-1.5 text-xs font-medium rounded-lg bg-[#17211B] border border-white/[0.08] text-[#F5F7F5] hover:border-[#8BEE42]/30"
            >
              <LogIn className="w-3 h-3" />
              <span>Login</span>
            </button>
            <button
              type="button"
              onClick={() => handleNavClick('register')}
              className="flex items-center justify-center gap-1 py-1.5 text-xs font-semibold rounded-lg bg-[#8BEE42] text-[#06130a] hover:brightness-105"
            >
              <UserPlus className="w-3 h-3" />
              <span>Register</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );

  const isAssistantView = currentView === 'assistant';

  return (
    <div
      className={`fs-workspace flex flex-col text-[#F5F7F5] ${
        isAssistantView ? 'h-screen overflow-hidden' : ''
      }`}
    >
      {/* Sticky Frosted Claude Topbar */}
      <header className="sticky top-0 z-30 h-16 px-4 sm:px-5 flex items-center gap-3 bg-[#080B0A]/80 backdrop-blur-md border-b border-white/[0.08]">
        {!onboardingLocked && (
          <button
            type="button"
            className="lg:hidden w-[38px] h-[38px] rounded-[10px] border border-white/[0.08] bg-[#111916] grid place-items-center text-[#F5F7F5] hover:border-[#8BEE42]/30"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Open navigation menu"
          >
            <Menu className="w-[18px] h-[18px]" />
          </button>
        )}

        <button
          type="button"
          onClick={() => handleNavClick(isAuthenticated ? 'dashboard' : 'foundation')}
          className="flex items-center gap-2.5 text-left font-semibold text-base tracking-[-0.02em] shrink-0"
          aria-label="FinSight AI home"
        >
          <FinSightLogoMark size={28} />
          <span className="whitespace-nowrap text-[#F5F7F5]">
            FinSight{' '}
            <b className="font-semibold bg-gradient-to-br from-[#d4fa45] to-[#22c55e] bg-clip-text text-transparent">
              AI
            </b>
          </span>
        </button>

        {/* Section Tabs on Dashboard or Context Title on Other Pages */}
        {!onboardingLocked && currentView === 'dashboard' ? (
          <nav className="hidden xl:flex items-center gap-1 ml-4 overflow-x-auto" aria-label="Sections">
            {DASHBOARD_TABS.map((tab) => {
              const isOn = activeDashTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleDashTabClick(tab)}
                  className={`px-3.5 py-2 rounded-[10px] text-[13.5px] whitespace-nowrap transition-colors ${
                    isOn
                      ? 'bg-[#17211B] text-[#F5F7F5] border border-white/[0.08]'
                      : 'text-[#A0AAA4] hover:text-[#F5F7F5] hover:bg-white/[0.06] border border-transparent'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>
        ) : (
          <div className="hidden md:flex items-center gap-2.5 ml-4 min-w-0">
            <h1 className="text-sm font-medium text-[#F5F7F5] truncate">{viewMeta.title}</h1>
            {(() => {
              const cur = preferences?.preferred_currency || 'INR';
              const loc = preferences?.locale || 'en-IN';
              const sym = cur === 'INR' ? '₹' : cur === 'USD' ? '$' : cur === 'EUR' ? '€' : cur === 'GBP' ? '£' : '';
              const region = loc === 'en-IN' ? 'India' : loc === 'en-US' ? 'US' : loc;
              return (
                <span
                  title={`${cur} (${loc})`}
                  className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.04] border border-white/[0.08] text-[11px] font-medium text-[#A0AAA4]"
                >
                  <Globe className="w-3 h-3 text-[#8BEE42]" />
                  <span className="text-[#F5F7F5]">{sym} {cur}</span>
                  <span className="text-white/25">·</span>
                  <span>{region}</span>
                </span>
              );
            })()}
          </div>
        )}

        <div className="flex-1" />

        {/* Quick Search */}
        {!onboardingLocked && (
          <form onSubmit={handleSearchSubmit} className="relative hidden md:block">
            <Search className="w-4 h-4 text-[#68736C] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={quickSearch}
              onChange={(e) => setQuickSearch(e.target.value)}
              placeholder="Search transactions"
              aria-label="Search transactions"
              className="h-[38px] w-48 lg:w-56 focus:lg:w-64 rounded-[10px] border border-white/[0.08] bg-[#111916] pl-9 pr-3 text-xs text-[#F5F7F5] placeholder-[#68736C] transition-all"
            />
          </form>
        )}

        {/* Right Utility Cluster */}
        <div className="flex items-center gap-2 shrink-0">
          {!onboardingLocked && (
            <button
              type="button"
              onClick={() => onNavigate('assistant')}
              className="hidden sm:inline-flex items-center gap-1.5 h-[38px] px-3 rounded-[10px] bg-[#8BEE42]/[0.1] hover:bg-[#8BEE42]/[0.18] border border-[#8BEE42]/[0.25] text-[#8BEE42] text-xs font-semibold transition-colors"
            >
              <Bot className="w-3.5 h-3.5" />
              <span>Ask AI</span>
            </button>
          )}

          <div className="hidden 2xl:flex items-center gap-1.5 h-[38px] px-2.5 rounded-[10px] border border-white/[0.08] bg-[#111916] text-[11px]">
            <Server className={`w-3.5 h-3.5 ${backendReachable ? 'text-[#36D98A]' : 'text-[#FF7A7A]'}`} />
            <span className="font-medium text-[#A0AAA4]">API</span>
            <span className="text-white/[0.15]">|</span>
            <Database className={`w-3.5 h-3.5 ${databaseReady ? 'text-[#36D98A]' : 'text-[#f5c36b]'}`} />
            <span className="font-medium text-[#A0AAA4]">PG</span>
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={isLoading}
            aria-label="Refresh system status"
            onMouseEnter={(e) => showTooltip(e.currentTarget, 'Refresh system status', false)}
            onMouseLeave={hideTooltip}
            className="fs-icon-btn w-[38px] h-[38px] rounded-[10px] border border-white/[0.08] bg-[#111916] hover:border-[#8BEE42]/30 hover:bg-[#17211B] grid place-items-center text-[#A0AAA4] hover:text-[#F5F7F5] transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
          </button>

          {isAuthenticated && !onboardingLocked && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotificationsOpen((prev) => !prev)}
                aria-label="Notifications"
                aria-expanded={notificationsOpen}
                onMouseEnter={(e) => showTooltip(e.currentTarget, 'Notifications', false)}
                onMouseLeave={hideTooltip}
                className="fs-icon-btn relative w-[38px] h-[38px] rounded-[10px] border border-white/[0.08] bg-[#111916] hover:border-[#8BEE42]/30 hover:bg-[#17211B] grid place-items-center text-[#F5F7F5] transition-colors"
              >
                <Bell className="w-[18px] h-[18px]" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 rounded-full bg-[#8BEE42] text-[#06130a] text-[10px] font-semibold grid place-items-center">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notificationsOpen && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 rounded-[14px] bg-[#0D1210] border border-[#8BEE42]/25 shadow-2xl z-50 overflow-hidden animate-slideUp">
                  <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#F5F7F5]">
                      Notifications ({unreadCount} unread)
                    </span>
                    <div className="flex items-center gap-2.5">
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={handleMarkAllRead}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[#8BEE42] hover:underline"
                        >
                          <CheckCheck className="w-3.5 h-3.5" />
                          <span>Mark all read</span>
                        </button>
                      )}
                      {notifications.length > 0 && (
                        <button
                          type="button"
                          onClick={() => void handleClearNotifications()}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[#A0AAA4] hover:text-[#FF7A7A] transition-colors"
                          title="Clear all notifications"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Clear</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="max-h-72 overflow-y-auto divide-y divide-white/[0.08]">
                    {notifications.length === 0 ? (
                      <div className="p-6 text-center text-xs text-[#68736C]">
                        No notifications yet. Upcoming bill, subscription, and EMI reminders will appear here.
                      </div>
                    ) : (
                      notifications.map((n) => (
                        <div
                          key={n.id}
                          className={`px-4 py-3 text-xs transition-colors ${
                            n.is_read ? 'bg-[#0D1210]' : 'bg-[#17211B]/70'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="font-semibold text-[#F5F7F5]">{n.title}</p>
                            {!n.is_read && (
                              <button
                                type="button"
                                onClick={() => handleMarkNotificationRead(n.id)}
                                className="text-[10px] text-[#8BEE42] hover:underline shrink-0"
                              >
                                Read
                              </button>
                            )}
                          </div>
                          <p className="text-[#A0AAA4] mt-0.5 leading-snug">{n.message}</p>
                        </div>
                      ))
                    )}
                  </div>

                  <div className="px-4 py-2.5 bg-[#111916] border-t border-white/[0.08] flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => {
                        setNotificationsOpen(false);
                        onNavigate('reminders');
                      }}
                      className="text-xs font-semibold text-[#8BEE42] hover:underline"
                    >
                      Open Reminders &amp; Notifications →
                    </button>
                    <button
                      type="button"
                      onClick={() => setNotificationsOpen(false)}
                      className="text-xs text-[#68736C] hover:text-[#F5F7F5]"
                    >
                      Close
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {isAuthenticated && user ? (
            <div className="relative">
              <button
                type="button"
                onClick={() => setUserMenuOpen((prev) => !prev)}
                aria-label="Account menu"
                className="flex items-center gap-2 rounded-full p-0.5 pr-2 border border-white/[0.08] bg-[#111916] hover:border-[#8BEE42]/30 transition-colors"
              >
                <span className="w-8 h-8 rounded-full grid place-items-center font-semibold text-xs bg-gradient-to-br from-[#A78BFA] to-[#5B9CFF] text-white">
                  {initials}
                </span>
                <span className="hidden md:inline text-xs font-medium text-[#F5F7F5] max-w-[100px] truncate">
                  {user.full_name?.split(' ')[0] || 'Account'}
                </span>
              </button>

              {userMenuOpen && (
                <div className="absolute right-0 mt-2 w-56 rounded-2xl bg-[#0D1210] border border-[#8BEE42]/25 shadow-2xl py-1.5 z-50 animate-slideUp">
                  <div className="px-3.5 py-2 border-b border-white/[0.08]">
                    <p className="text-xs font-semibold text-[#F5F7F5] truncate">{user.full_name}</p>
                    <p className="text-[11px] text-[#68736C] truncate">{user.email}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleNavClick('profile')}
                    className="w-full px-3.5 py-2 text-left text-xs text-[#A0AAA4] hover:text-[#F5F7F5] hover:bg-white/[0.06] flex items-center gap-2"
                  >
                    <UserIcon className="w-3.5 h-3.5" />
                    <span>My Profile</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleNavClick('preferences')}
                    className="w-full px-3.5 py-2 text-left text-xs text-[#A0AAA4] hover:text-[#F5F7F5] hover:bg-white/[0.06] flex items-center gap-2"
                  >
                    <Sliders className="w-3.5 h-3.5" />
                    <span>Regional Preferences</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleNavClick('sessions')}
                    className="w-full px-3.5 py-2 text-left text-xs text-[#A0AAA4] hover:text-[#F5F7F5] hover:bg-white/[0.06] flex items-center gap-2"
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    <span>Active Sessions</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleNavClick('settings')}
                    className="w-full px-3.5 py-2 text-left text-xs text-[#A0AAA4] hover:text-[#F5F7F5] hover:bg-white/[0.06] flex items-center gap-2"
                  >
                    <Settings className="w-3.5 h-3.5" />
                    <span>Workspace Settings</span>
                  </button>
                  {pinStatus?.pin_enabled && (
                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen(false);
                        void lockApp();
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs text-[#8BEE42] hover:bg-[#8BEE42]/10 flex items-center gap-2"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>Lock App Now</span>
                    </button>
                  )}
                  <div className="my-1 border-t border-white/[0.08]" />
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="w-full px-3.5 py-2 text-left text-xs font-semibold text-[#FF7A7A] hover:bg-[#FF7A7A]/10 flex items-center gap-2"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sign Out</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onNavigate('login')}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold text-[#A0AAA4] hover:text-[#F5F7F5] hover:bg-white/[0.06]"
              >
                Login
              </button>
              <button
                type="button"
                onClick={() => onNavigate('register')}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#8BEE42] text-[#06130a] hover:brightness-105"
              >
                Get Started
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Mobile Drawer */}
      {!onboardingLocked && mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/65 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 w-72 max-w-[85vw] h-full p-2">
            {renderSidebarContent(false)}
          </aside>
        </div>
      )}

      {/* Main Claude Shell Row */}
      <div
        className={`flex-1 flex gap-5 p-3 sm:p-5 max-w-[1700px] w-full mx-auto ${
          isAssistantView ? 'min-h-0 overflow-hidden' : ''
        }`}
      >
        {!onboardingLocked && (
          <aside
            aria-label="Main navigation"
            className={`hidden lg:block shrink-0 transition-all duration-300 ${
              sidebarCollapsed ? 'w-[72px]' : 'w-[236px]'
            }`}
          >
            <div className="sticky top-[84px] h-[calc(100vh-104px)]">
              {renderSidebarContent(sidebarCollapsed)}
            </div>
          </aside>
        )}

        <div
          className={`flex-1 min-w-0 flex flex-col gap-4 ${
            isAssistantView ? 'min-h-0 overflow-hidden' : ''
          }`}
        >
          {isAuthenticated && user && !user.onboarding_completed && currentView !== 'onboarding' && (
            <div className="bg-[#8BEE42]/10 border border-[#8BEE42]/30 rounded-xl px-4 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-[#F5F7F5]">
                <Sparkles className="w-4 h-4 text-[#8BEE42] shrink-0" />
                <span>
                  Complete your onboarding setup (INR, timezone, and optional account import) to personalize your workspace.
                </span>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('onboarding')}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-[#8BEE42] text-[#06130a] font-semibold hover:brightness-105 shrink-0"
              >
                <span>Resume Onboarding</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <main
            id="top"
            key={currentView}
            className={`flex-1 min-w-0 fs-page-stage ${
              isAssistantView ? 'min-h-0 overflow-hidden flex flex-col' : ''
            }`}
          >
            {children}
          </main>
        </div>
      </div>

      {tooltip && (
        <div
          role="tooltip"
          className="fs-tooltip"
          style={{
            left: tooltip.x,
            top: tooltip.y,
            transform: tooltip.side ? 'translateY(-50%)' : 'translateX(-50%)',
          }}
        >
          {tooltip.label}
        </div>
      )}
    </div>
  );
};
