import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { BudgetsPage } from '../pages/budgets/BudgetsPage';
import { GoalsPage } from '../pages/goals/GoalsPage';
import { InsurancePage } from '../pages/insurance/InsurancePage';
import { BrandShowcaseTab } from '../pages/settings/BrandShowcaseTab';
import { analyticsApi } from '../services/analyticsApi';
import { financeApi } from '../services/financeApi';

vi.mock('../services/analyticsApi', () => ({
  analyticsApi: {
    getDashboard: vi.fn(),
  },
}));

vi.mock('../services/financeApi', () => ({
  financeApi: {
    listCategories: vi.fn(),
  },
}));

describe('Unified Claude Theme & Feature Pages (Budgets, Goals, Insurance, Brand)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.mocked(analyticsApi.getDashboard).mockResolvedValue({
      total_assets: '125000.00',
      total_liabilities: '0.00',
      net_financial_position: '125000.00',
      account_count: 2,
      balance_as_of_note: '',
      period_bounds: {
        period: 'this_month',
        label: 'This Month',
        start_date: '2026-11-01',
        end_date: '2026-11-30',
        timezone: 'Asia/Kolkata',
        is_partial_period: true,
        days_in_period: 30,
        elapsed_days: 29,
      },
      total_income: '105000.00',
      total_expenses: '25000.00',
      net_savings: '80000.00',
      savings_rate_pct: 76.19,
      income_comparison: {
        current_value: '105000',
        previous_value: '100000',
        absolute_difference: '5000',
        percentage_change: 5,
        trend_direction: 'up',
        is_zero_baseline: false,
      },
      expense_comparison: {
        current_value: '25000',
        previous_value: '24000',
        absolute_difference: '1000',
        percentage_change: 4.17,
        trend_direction: 'up',
        is_zero_baseline: false,
      },
      savings_comparison: {
        current_value: '80000',
        previous_value: '76000',
        absolute_difference: '4000',
        percentage_change: 5.26,
        trend_direction: 'up',
        is_zero_baseline: false,
      },
      income_vs_expense_series: [],
      spending_by_category: [
        {
          category_id: 'cat-food',
          category_name: 'Food & Dining',
          total_amount: '15000.00',
          transaction_count: 14,
          average_amount: '1071.43',
          percentage: 60,
        },
      ],
      monthly_spending_trend: [],
      account_balances: [],
      accounts: [],
      recent_transactions: [],
      is_empty_state: false,
      traceability: {
        formula: '',
        included_transaction_count: 0,
        excluded_transfer_count: 0,
        excluded_reversed_count: 0,
        currency: 'INR',
      },
    });
    vi.mocked(financeApi.listCategories).mockResolvedValue([]);
  });

  it('tracks category budgets against live backend current-month expenses and detects over-budget categories', async () => {
    render(<BudgetsPage onNavigate={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText(/Over budget by ₹3,000\.00/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Add Budget/i }));
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'Entertainment' } });
    fireEvent.change(screen.getByLabelText('Monthly Limit (INR)'), { target: { value: '4000' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Budget/i }));

    expect(screen.getByText('Entertainment')).toBeInTheDocument();
  });

  it('manages savings goals and records cash contributions accurately', () => {
    render(<GoalsPage />);

    expect(screen.getByText('Emergency Fund')).toBeInTheDocument();
    const addButtons = screen.getAllByRole('button', { name: /Add Money/i });
    fireEvent.click(addButtons[0]);

    fireEvent.change(screen.getByLabelText('Contribution Amount (INR)'), {
      target: { value: '10000' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Add Contribution/i }));

    expect(screen.getByText(/₹1,30,000\.00/)).toBeInTheDocument();
  });

  it('displays masked insurance policy numbers and creates new policies', () => {
    render(<InsurancePage />);

    expect(screen.getByText('Star Health')).toBeInTheDocument();
    expect(screen.getByText('••••1742')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Add Policy/i }));
    fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'HDFC ERGO' } });
    fireEvent.change(screen.getByLabelText('Policy Number'), { target: { value: 'HE99112233' } });
    fireEvent.change(screen.getByLabelText('Premium (INR)'), { target: { value: '12000' } });
    fireEvent.change(screen.getByLabelText('Coverage (INR)'), { target: { value: '1500000' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Policy/i }));

    expect(screen.getByText('HDFC ERGO')).toBeInTheDocument();
    expect(screen.getByText('••••2233')).toBeInTheDocument();
  });

  it('renders Claude FinSight AI Brand & Icons showcase without bundled trademark bank logos', () => {
    render(<BrandShowcaseTab />);

    expect(screen.getByText('Logo System')).toBeInTheDocument();
    expect(screen.getByText('Icon Library')).toBeInTheDocument();
    expect(screen.getByText('AI Identity Orbit')).toBeInTheDocument();
    expect(screen.getByText('Indian Bank Badges')).toBeInTheDocument();
    expect(screen.getByText('State Bank of India')).toBeInTheDocument();
  });
});
