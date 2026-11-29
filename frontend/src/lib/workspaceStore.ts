export interface BudgetLimitItem {
  id: string;
  category: string;
  limit: number;
}

export interface SavingsGoalContribution {
  date: string;
  amount: number;
}

export interface SavingsGoalItem {
  id: string;
  name: string;
  saved: number;
  target: number;
  targetDate: string;
  color: string;
  history: SavingsGoalContribution[];
}

export interface InsurancePolicyItem {
  id: string;
  provider: string;
  policyType: 'Health' | 'Life' | 'Vehicle' | 'Home' | 'Other';
  policyNumber: string;
  premium: number;
  frequency: 'Monthly' | 'Half-yearly' | 'Yearly';
  nextRenewal: string;
  coverage: number;
  linkedBillId?: string;
  reminderEnabled?: boolean;
  lastPaidDate?: string;
  paidCount?: number;
}

const KEYS = {
  budgets: 'fs-budgets-v1',
  goals: 'fs-goals-v1',
  insurance: 'fs-insurance-v1',
};

let activeWorkspaceUserId: string | null = null;

function isTestMode(): boolean {
  return typeof import.meta !== 'undefined' && import.meta.env?.MODE === 'test';
}

export function setActiveWorkspaceUser(userId: string | null): void {
  const normalized = userId ? String(userId).trim() : null;
  if (normalized === activeWorkspaceUserId) return;
  activeWorkspaceUserId = normalized;
  if (!isTestMode()) {
    // Purge legacy unscoped shared keys so data never bleeds across accounts on the same browser.
    try {
      localStorage.removeItem(KEYS.budgets);
      localStorage.removeItem(KEYS.goals);
      localStorage.removeItem(KEYS.insurance);
    } catch {
      // ignore
    }
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('fs:workspace-user-changed'));
  }
}

function getScopedKey(baseKey: string): string | null {
  if (activeWorkspaceUserId) {
    return `${baseKey}:${activeWorkspaceUserId}`;
  }
  return isTestMode() ? baseKey : null;
}

function futureIsoDate(daysAhead: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  return d.toISOString().slice(0, 10);
}

const DEFAULT_BUDGETS: BudgetLimitItem[] = [
  { id: 'b-1', category: 'Food & Dining', limit: 12000 },
  { id: 'b-2', category: 'Groceries', limit: 9000 },
  { id: 'b-3', category: 'Transport', limit: 5000 },
  { id: 'b-4', category: 'Shopping', limit: 6000 },
  { id: 'b-5', category: 'Utilities', limit: 6000 },
];

const DEFAULT_GOALS: SavingsGoalItem[] = [
  {
    id: 'g-1',
    name: 'Emergency Fund',
    saved: 120000,
    target: 300000,
    targetDate: futureIsoDate(180),
    color: '#8BEE42',
    history: [],
  },
  {
    id: 'g-2',
    name: 'Goa Trip',
    saved: 18500,
    target: 40000,
    targetDate: futureIsoDate(120),
    color: '#5B9CFF',
    history: [],
  },
  {
    id: 'g-3',
    name: 'New Laptop',
    saved: 55000,
    target: 90000,
    targetDate: futureIsoDate(240),
    color: '#A78BFA',
    history: [],
  },
];

const DEFAULT_INSURANCE: InsurancePolicyItem[] = [
  {
    id: 'ins-1',
    provider: 'Star Health',
    policyType: 'Health',
    policyNumber: 'SH88231742',
    premium: 18500,
    frequency: 'Yearly',
    nextRenewal: futureIsoDate(75),
    coverage: 1000000,
  },
  {
    id: 'ins-2',
    provider: 'LIC',
    policyType: 'Life',
    policyNumber: 'LI55102938',
    premium: 24000,
    frequency: 'Yearly',
    nextRenewal: futureIsoDate(160),
    coverage: 5000000,
  },
  {
    id: 'ins-3',
    provider: 'ICICI Lombard',
    policyType: 'Vehicle',
    policyNumber: 'IL90471265',
    premium: 9800,
    frequency: 'Yearly',
    nextRenewal: futureIsoDate(32),
    coverage: 600000,
  },
];

function readStore<T>(baseKey: string, testFallback: T, emptyValue: T): T {
  const key = getScopedKey(baseKey);
  if (!key) return emptyValue;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return isTestMode() ? testFallback : emptyValue;
    const parsed = JSON.parse(raw) as T;
    return Array.isArray(parsed) ? parsed : isTestMode() ? testFallback : emptyValue;
  } catch {
    return isTestMode() ? testFallback : emptyValue;
  }
}

function writeStore<T>(baseKey: string, value: T): void {
  const key = getScopedKey(baseKey);
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

export function loadBudgets(): BudgetLimitItem[] {
  return readStore(KEYS.budgets, DEFAULT_BUDGETS, []);
}

export function saveBudgets(items: BudgetLimitItem[]): void {
  writeStore(KEYS.budgets, items);
}

export function loadSavingsGoals(): SavingsGoalItem[] {
  return readStore(KEYS.goals, DEFAULT_GOALS, []);
}

export function saveSavingsGoals(items: SavingsGoalItem[]): void {
  writeStore(KEYS.goals, items);
}

export function loadInsurancePolicies(): InsurancePolicyItem[] {
  return readStore(KEYS.insurance, DEFAULT_INSURANCE, []);
}

export function saveInsurancePolicies(items: InsurancePolicyItem[]): void {
  writeStore(KEYS.insurance, items);
}
