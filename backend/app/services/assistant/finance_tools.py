import datetime as dt
from decimal import ROUND_HALF_UP, Decimal, localcontext
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.bills import Bill
from app.models.loans import Loan
from app.models.subscriptions import Subscription
from app.models.user import User
from app.repositories.forecasting.forecast_repository import ForecastRepository
from app.repositories.intelligence.intelligence_repository import IntelligenceRepository
from app.schemas.assistant import EvidenceItem
from app.services.ai.intelligence_service import IntelligenceService
from app.services.bills.status_engine import resolve_user_today
from app.services.forecasting.commitment_forecaster import collect_upcoming_commitments
from app.services.forecasting.forecast_service import ForecastService
from app.services.loans.emi_engine import calculate_emi_summary
from app.services.subscriptions.subscription_math import (
    compute_monthly_and_annual_equivalent,
    quantize_inr,
)

LIABILITY_ACCOUNT_TYPES = {"credit_card", "loan_liability"}


def _ev_id(prefix: str, idx: int) -> str:
    return f"{prefix}_{idx}"


def tool_get_account_balances(
    db: Session, user: User
) -> tuple[dict[str, Any], list[EvidenceItem]]:
    repo = ForecastRepository()
    tz = repo.get_user_timezone(db, user.id)
    as_of = resolve_user_today(tz)
    now_utc = dt.datetime.now(dt.UTC).isoformat()
    accounts = repo.list_active_accounts(db, user.id)
    liquid_total = Decimal("0.00")
    liability_total = Decimal("0.00")
    rows: list[dict[str, Any]] = []
    evidence: list[EvidenceItem] = []

    for idx, acc in enumerate(accounts, start=1):
        bal = Decimal(acc.current_balance or Decimal("0.00"))
        is_liab = acc.account_type in LIABILITY_ACCOUNT_TYPES
        if is_liab:
            liability_total += bal
        else:
            liquid_total += bal
        updated_iso = acc.updated_at.isoformat() if getattr(acc, "updated_at", None) else now_utc
        rows.append(
            {
                "account_id": str(acc.id),
                "name": acc.name,
                "account_type": acc.account_type,
                "institution_name": getattr(acc, "institution_name", None),
                "status": acc.status,
                "is_liability": is_liab,
                "current_balance_inr": str(bal),
                "balance_updated_at": updated_iso,
            }
        )
        evidence.append(
            EvidenceItem(
                evidence_id=_ev_id("acc", idx),
                origin="personal_financial_record",
                title=f"Account Balance: {acc.name}",
                summary=(
                    f"Current verified {'liability' if is_liab else 'balance'}: INR {bal:,.2f} "
                    f"({acc.account_type}, status: {acc.status}, updated: {updated_iso[:10]})."
                ),
                source_reference=f"account:{acc.id}",
                is_confirmed_source=True,
                meta={"evidence_category": "VERIFIED_PERSONAL_DATA", "updated_at": updated_iso},
            )
        )

    return (
        {
            "evidence_category": "VERIFIED_PERSONAL_DATA",
            "as_of_date": as_of.isoformat(),
            "as_of_timestamp": now_utc,
            "timezone": tz,
            "account_count": len(rows),
            "liquid_balance_inr": str(liquid_total),
            "liability_balance_inr": str(liability_total),
            "net_position_inr": str(liquid_total - liability_total),
            "accounts": rows,
        },
        evidence,
    )


def _match_category_filter(tx: Any, category_query: str) -> bool:
    q = category_query.lower()
    aliases = {
        "food": ("food", "dining", "restaurant", "swiggy", "zomato", "cafe"),
        "groceries": ("grocer", "supermarket", "bigbasket", "blinkit", "zepto"),
        "entertainment": ("entertainment", "movie", "ott", "netflix", "hotstar", "spotify", "gaming"),
        "transport": ("transport", "uber", "ola", "fuel", "petrol", "metro", "commute"),
        "travel": ("travel", "flight", "hotel", "train", "irctc", "trip"),
        "utilities": ("utilit", "electricity", "water", "internet", "broadband", "gas", "bill"),
        "shopping": ("shop", "amazon", "flipkart", "myntra", "retail"),
        "healthcare": ("health", "medical", "pharmacy", "hospital", "doctor"),
        "subscription": ("subscript", "netflix", "spotify", "hotstar", "prime"),
    }
    terms = aliases.get(q, (q,))
    cat_name = (tx.category.name if tx.category else "").lower()
    desc = (tx.description or "").lower()
    merch = (tx.merchant_payee or "").lower()
    return any(t in cat_name or t in desc or t in merch for t in terms)


def tool_get_spending_summary(
    db: Session,
    user: User,
    *,
    days: int = 30,
    category_query: str | None = None,
    period_mode: str = "rolling",
) -> tuple[dict[str, Any], list[EvidenceItem]]:
    fc_repo = ForecastRepository()
    intel_repo = IntelligenceRepository()
    tz = fc_repo.get_user_timezone(db, user.id)
    today = resolve_user_today(tz)

    if period_mode == "current_month":
        start_date = today.replace(day=1)
        prev_end = start_date - dt.timedelta(days=1)
        prev_start = prev_end.replace(day=1)
    else:
        safe_days = min(max(7, days), 365)
        start_date = today - dt.timedelta(days=safe_days)
        prev_end = start_date - dt.timedelta(days=1)
        prev_start = prev_end - dt.timedelta(days=safe_days)

    txs = intel_repo.list_eligible_transactions(
        db, user.id, date_from=prev_start, date_to=today, include_transfers=False
    )
    curr_txs = [t for t in txs if start_date <= t.transaction_date <= today]
    prev_txs = [t for t in txs if prev_start <= t.transaction_date <= prev_end]

    all_curr_expenses = [t for t in curr_txs if t.transaction_type == "expense"]
    all_prev_expenses = [t for t in prev_txs if t.transaction_type == "expense"]
    incomes = [t for t in curr_txs if t.transaction_type == "income"]
    prev_incomes = [t for t in prev_txs if t.transaction_type == "income"]

    if category_query:
        expenses = [t for t in all_curr_expenses if _match_category_filter(t, category_query)]
        prev_expenses = [t for t in all_prev_expenses if _match_category_filter(t, category_query)]
    else:
        expenses = all_curr_expenses
        prev_expenses = all_prev_expenses

    expenses_sorted = sorted(expenses, key=lambda t: (t.transaction_date, t.created_at), reverse=True)
    total_exp = quantize_inr(sum((Decimal(t.amount) for t in expenses), Decimal("0.00")))
    prev_exp = quantize_inr(sum((Decimal(t.amount) for t in prev_expenses), Decimal("0.00")))
    overall_exp = quantize_inr(sum((Decimal(t.amount) for t in all_curr_expenses), Decimal("0.00")))
    total_inc = quantize_inr(sum((Decimal(t.amount) for t in incomes), Decimal("0.00")))
    prev_inc = quantize_inr(sum((Decimal(t.amount) for t in prev_incomes), Decimal("0.00")))

    diff_inr = quantize_inr(total_exp - prev_exp)
    diff_pct: str | None = None
    if prev_exp > Decimal("0.00"):
        diff_pct = str(
            ((total_exp - prev_exp) / prev_exp * Decimal("100")).quantize(
                Decimal("0.1"), rounding=ROUND_HALF_UP
            )
        )

    by_cat: dict[str, Decimal] = {}
    by_merchant: dict[str, Decimal] = {}
    for t in expenses:
        c_name = t.category.name if t.category else "Uncategorized"
        by_cat[c_name] = by_cat.get(c_name, Decimal("0.00")) + Decimal(t.amount)
        m_name = (t.merchant_payee or t.description or "Other").strip()[:60]
        by_merchant[m_name] = by_merchant.get(m_name, Decimal("0.00")) + Decimal(t.amount)

    top_cats = [
        {"category": k, "amount_inr": str(quantize_inr(v))}
        for k, v in sorted(by_cat.items(), key=lambda x: x[1], reverse=True)[:8]
    ]
    top_merchants = [
        {"merchant": k, "amount_inr": str(quantize_inr(v))}
        for k, v in sorted(by_merchant.items(), key=lambda x: x[1], reverse=True)[:6]
    ]
    sample_txs = [
        {
            "date": t.transaction_date.isoformat(),
            "amount_inr": str(t.amount),
            "description": t.description or t.merchant_payee or "Transaction",
            "merchant": t.merchant_payee,
            "category": t.category.name if t.category else "Uncategorized",
        }
        for t in expenses_sorted[:8]
    ]

    cat_label = f" ({category_query.title()})" if category_query else ""
    evidence = [
        EvidenceItem(
            evidence_id="spend_calc_1",
            origin="deterministic_calculation",
            title=f"Spending Summary{cat_label} ({start_date} to {today})",
            summary=(
                f"Computed over {len(expenses)} non-transfer expenses totaling INR {total_exp:,.2f} "
                f"(previous period {prev_start} to {prev_end}: INR {prev_exp:,.2f}) "
                f"and {len(incomes)} inflows totaling INR {total_inc:,.2f}."
            ),
            source_reference=f"transactions:{start_date}:{today}",
            is_confirmed_source=True,
            meta={"evidence_category": "CALCULATED_RESULT", "top_categories": top_cats[:4]},
        )
    ]

    return (
        {
            "evidence_category": "VERIFIED_PERSONAL_DATA",
            "period_start": start_date.isoformat(),
            "period_end": today.isoformat(),
            "previous_period_start": prev_start.isoformat(),
            "previous_period_end": prev_end.isoformat(),
            "category_filter": category_query,
            "expense_count": len(expenses),
            "previous_expense_count": len(prev_expenses),
            "income_count": len(incomes),
            "total_expense_inr": str(total_exp),
            "overall_period_expense_inr": str(overall_exp),
            "previous_expense_inr": str(prev_exp),
            "expense_change_inr": str(diff_inr),
            "expense_change_pct": diff_pct,
            "total_income_inr": str(total_inc),
            "previous_income_inr": str(prev_inc),
            "net_cashflow_inr": str(quantize_inr(total_inc - overall_exp)),
            "top_categories": top_cats,
            "top_merchants": top_merchants,
            "recent_matching_expenses": sample_txs,
        },
        evidence,
    )


def tool_get_loan_portfolio(
    db: Session, user: User
) -> tuple[dict[str, Any], list[EvidenceItem]]:
    loans = list(
        db.scalars(
            select(Loan)
            .where(Loan.user_id == user.id, Loan.status.in_(("active", "in_repayment", "paused")))
            .order_by(Loan.next_emi_due_date.asc().nullslast())
        ).all()
    )
    freq_to_monthly = {
        "monthly": Decimal("1"),
        "quarterly": Decimal("1") / Decimal("3"),
        "weekly": Decimal("4.3333"),
    }
    total_outstanding = Decimal("0.00")
    total_monthly_emi = Decimal("0.00")
    rows: list[dict[str, Any]] = []
    for ln in loans[:25]:
        out_p = quantize_inr(Decimal(ln.current_outstanding_principal or Decimal("0.00")))
        emi = quantize_inr(Decimal(ln.emi_amount or Decimal("0.00")))
        total_outstanding += out_p
        if ln.status != "paused":
            mult = freq_to_monthly.get(ln.emi_frequency, Decimal("1"))
            total_monthly_emi += emi * mult
        rows.append(
            {
                "loan_id": str(ln.id),
                "loan_name": ln.loan_name,
                "lender_name": ln.lender_name,
                "loan_type": ln.loan_type,
                "status": ln.status,
                "outstanding_principal_inr": str(out_p),
                "interest_rate_pct": str(ln.interest_rate),
                "interest_rate_type": ln.interest_rate_type,
                "calculation_method": ln.calculation_method,
                "emi_amount_inr": str(emi),
                "emi_frequency": ln.emi_frequency,
                "remaining_tenure_months": ln.remaining_tenure_months,
                "next_emi_due_date": ln.next_emi_due_date.isoformat() if ln.next_emi_due_date else None,
            }
        )

    evidence: list[EvidenceItem] = []
    if rows:
        evidence.append(
            EvidenceItem(
                evidence_id="loans_1",
                origin="personal_financial_record",
                title=f"Active Loans ({len(rows)})",
                summary=(
                    f"{len(rows)} loan(s) · Total outstanding INR {quantize_inr(total_outstanding):,.2f} "
                    f"· Monthly EMI burden INR {quantize_inr(total_monthly_emi):,.2f}."
                ),
                source_reference="loans:portfolio",
                is_confirmed_source=True,
                meta={"evidence_category": "VERIFIED_PERSONAL_DATA"},
            )
        )
    return (
        {
            "evidence_category": "VERIFIED_PERSONAL_DATA",
            "active_loan_count": len(rows),
            "total_outstanding_principal_inr": str(quantize_inr(total_outstanding)),
            "total_monthly_emi_inr": str(quantize_inr(total_monthly_emi)),
            "loans": rows,
        },
        evidence,
    )


def tool_get_upcoming_commitments(
    db: Session, user: User, *, horizon_days: int = 30
) -> tuple[dict[str, Any], list[EvidenceItem]]:
    repo = ForecastRepository()
    tz = repo.get_user_timezone(db, user.id)
    as_of = resolve_user_today(tz)
    items, confirmed_total, unknown_cnt = collect_upcoming_commitments(
        db,
        repo,
        user.id,
        as_of_date=as_of,
        horizon_days=min(max(7, horizon_days), 180),
    )

    confirmed = [c for c in items if c.commitment_status == "confirmed"]
    unconfirmed = [c for c in items if c.commitment_status != "confirmed"]

    active_subs = db.scalars(
        select(Subscription)
        .where(
            Subscription.user_id == user.id,
            Subscription.status.in_(("active", "trial", "paused")),
        )
        .order_by(Subscription.next_renewal_date.asc().nullslast())
    ).all()
    insurance_bills = db.scalars(
        select(Bill)
        .where(
            Bill.user_id == user.id,
            Bill.bill_category == "insurance",
            Bill.stored_status != "archived",
        )
        .order_by(Bill.due_date.asc())
    ).all()

    freq_months_map = {
        "monthly": Decimal("1.0"),
        "quarterly": Decimal("3.0"),
        "half_yearly": Decimal("6.0"),
        "yearly": Decimal("12.0"),
        "weekly": Decimal("0.25"),
    }
    est_monthly_total = Decimal("0.00")
    est_annual_total = Decimal("0.00")
    actual_paid_all_time = Decimal("0.00")
    active_count = 0
    trial_count = 0
    paused_count = 0

    sub_summary_rows = []
    for sub in active_subs[:50]:
        monthly_eq, annual_eq = compute_monthly_and_annual_equivalent(
            sub.amount, sub.billing_frequency, sub.custom_interval_days
        )
        completed_payments = [p for p in (sub.payments or []) if p.payment_status == "completed"]
        total_paid = quantize_inr(sum((Decimal(p.amount_paid) for p in completed_payments), Decimal("0.00")))
        cycle_months = freq_months_map.get(
            sub.billing_frequency,
            (Decimal(sub.custom_interval_days or 30) / Decimal("30")),
        )
        months_paid = (Decimal(len(completed_payments)) * cycle_months).quantize(Decimal("0.1"))
        actual_paid_all_time += total_paid
        if sub.status in {"active", "trial"}:
            active_count += 1
            if monthly_eq is not None:
                est_monthly_total += monthly_eq
            if annual_eq is not None:
                est_annual_total += annual_eq
        if sub.status == "trial":
            trial_count += 1
        elif sub.status == "paused":
            paused_count += 1
        sub_summary_rows.append(
            {
                "name": sub.subscription_name,
                "provider": sub.provider_name,
                "plan_name": sub.plan_name,
                "category": sub.category,
                "status": sub.status,
                "amount_inr": str(sub.amount) if sub.amount is not None else None,
                "is_amount_unknown": sub.amount is None,
                "billing_frequency": sub.billing_frequency,
                "monthly_equivalent_inr": str(monthly_eq) if monthly_eq is not None else None,
                "annual_equivalent_inr": str(annual_eq) if annual_eq is not None else None,
                "linked_account_id": str(sub.linked_account_id) if sub.linked_account_id else None,
                "linked_account_name": sub.linked_account.name if getattr(sub, "linked_account", None) else None,
                "next_renewal_date": sub.next_renewal_date.isoformat() if sub.next_renewal_date else None,
                "previous_renewal_date": sub.previous_renewal_date.isoformat() if sub.previous_renewal_date else None,
                "trial_end_date": sub.trial_end_date.isoformat() if sub.trial_end_date else None,
                "paid_cycles": len(completed_payments),
                "paid_months": str(months_paid),
                "total_paid_inr": str(total_paid),
            }
        )

    subscription_summary = {
        "total_listed": len(sub_summary_rows),
        "active_count": active_count,
        "trial_count": trial_count,
        "paused_count": paused_count,
        "estimated_monthly_cost_inr": str(quantize_inr(est_monthly_total)),
        "estimated_annual_cost_inr": str(quantize_inr(est_annual_total)),
        "total_actual_paid_all_time_inr": str(quantize_inr(actual_paid_all_time)),
    }

    ins_summary_rows = []
    for ib in insurance_bills[:10]:
        bill_payments = list(ib.payments or [])
        total_paid = quantize_inr(sum((Decimal(p.amount_paid) for p in bill_payments), Decimal("0.00")))
        ins_summary_rows.append(
            {
                "policy_name": ib.bill_name,
                "provider": ib.provider_name,
                "frequency": ib.frequency,
                "premium_inr": str(ib.expected_amount) if ib.expected_amount is not None else None,
                "due_date": ib.due_date.isoformat() if ib.due_date else None,
                "last_paid_date": ib.paid_at.date().isoformat() if ib.paid_at else None,
                "paid_cycles": len(bill_payments),
                "total_paid_inr": str(total_paid),
                "notes": ib.description,
            }
        )

    evidence: list[EvidenceItem] = [
        EvidenceItem(
            evidence_id="comm_1",
            origin="personal_financial_record",
            title=f"Upcoming Commitments (Next {horizon_days} days)",
            summary=(
                f"{len(confirmed)} confirmed bill/subscription/EMI obligations totaling INR {confirmed_total:,.2f}"
                + (
                    f" (+ {unknown_cnt} variable unknown-amount bills, {len(unconfirmed)} unconfirmed candidates)."
                    if unknown_cnt or unconfirmed
                    else "."
                )
            ),
            source_reference="commitments",
            is_confirmed_source=True,
        )
    ]
    if sub_summary_rows:
        evidence.append(
            EvidenceItem(
                evidence_id="subs_inventory_1",
                origin="personal_financial_record",
                title=f"Subscriptions from PostgreSQL ({len(sub_summary_rows)} plans · ₹{subscription_summary['estimated_monthly_cost_inr']}/mo)",
                summary="; ".join(
                    f"{s['name']} [{s['status']}] (₹{s['amount_inr'] or 'Variable'}/{s['billing_frequency']}, "
                    f"next: {s['next_renewal_date'] or '—'}, {s['paid_cycles']} paid = ₹{s['total_paid_inr']}, "
                    f"account: {s['linked_account_name'] or 'None'})"
                    for s in sub_summary_rows[:25]
                ),
                source_reference="subscriptions:inventory",
                is_confirmed_source=True,
            )
        )
    if ins_summary_rows:
        evidence.append(
            EvidenceItem(
                evidence_id="ins_inventory_1",
                origin="personal_financial_record",
                title=f"Insurance Policies ({len(ins_summary_rows)})",
                summary="; ".join(
                    f"{i['policy_name']} (INR {i['premium_inr'] or '0'}/{i['frequency'] or 'yearly'}, {i['paid_cycles']} payments)"
                    for i in ins_summary_rows[:5]
                ),
                source_reference="insurance:inventory",
                is_confirmed_source=True,
            )
        )

    return (
        {
            "as_of_date": as_of.isoformat(),
            "horizon_days": horizon_days,
            "confirmed_total_inr": str(confirmed_total),
            "unknown_variable_count": unknown_cnt,
            "confirmed_obligations": [
                {
                    "name": c.name,
                    "source_type": c.source_type,
                    "due_date": c.due_date.isoformat(),
                    "amount_inr": str(c.expected_amount) if c.expected_amount is not None else "Unknown (Variable)",
                    "certainty": c.amount_certainty,
                }
                for c in confirmed[:12]
            ],
            "unconfirmed_candidates": [
                {
                    "name": c.name,
                    "due_date": c.due_date.isoformat(),
                    "estimated_amount_inr": str(c.expected_amount),
                }
                for c in unconfirmed[:6]
            ],
            "subscription_summary": subscription_summary,
            "active_subscriptions": sub_summary_rows,
            "insurance_policies": ins_summary_rows,
        },
        evidence,
    )


def tool_get_forecast_and_insights(
    db: Session, user: User, *, horizon_days: int = 30
) -> tuple[dict[str, Any], list[EvidenceItem]]:
    fc_svc = ForecastService()
    intel_svc = IntelligenceService()

    ov = fc_svc.get_overview(db, user, horizon_days=min(max(7, horizon_days), 365))
    ins_list = intel_svc.list_insights(db, user)
    anom_list = intel_svc.list_anomalies(db, user, review_status="open")

    evidence: list[EvidenceItem] = [
        EvidenceItem(
            evidence_id="fc_1",
            origin="forecast_or_scenario",
            title=f"{ov.forecast.horizon_days}-Day Forecast ({ov.forecast.confidence_label})",
            summary=(
                f"Expected Income: {ov.cashflow.expected_income or 'Insufficient data'} INR; "
                f"Expected Expenses: {ov.cashflow.expected_expense or 'Insufficient data'} INR; "
                f"Projected Closing Liquid Balance: {ov.cashflow.projected_closing_balance or 'Insufficient data'} INR."
            ),
            source_reference=f"forecast:{ov.forecast.id}",
            is_confirmed_source=True,
            meta={"method": ov.forecast.method, "assumptions": ov.forecast.assumptions[:3]},
        )
    ]
    for idx, ex in enumerate(ov.explanations[:2], start=1):
        evidence.append(
            EvidenceItem(
                evidence_id=f"fc_exp_{idx}",
                origin="forecast_or_scenario",
                title=ex.title,
                summary=ex.narrative,
                source_reference=f"forecast_explanation:{ex.id}",
                is_confirmed_source=True,
            )
        )
    for idx, ins in enumerate(ins_list.items[:2], start=1):
        evidence.append(
            EvidenceItem(
                evidence_id=f"intel_ins_{idx}",
                origin="deterministic_calculation",
                title=ins.title,
                summary=ins.description,
                source_reference=f"insight:{ins.id}",
                is_confirmed_source=True,
            )
        )

    return (
        {
            "forecast_status": ov.forecast.status,
            "confidence": ov.forecast.confidence_label,
            "method": ov.forecast.method,
            "expected_income_inr": str(ov.cashflow.expected_income) if ov.cashflow.expected_income is not None else None,
            "expected_expense_inr": str(ov.cashflow.expected_expense) if ov.cashflow.expected_expense is not None else None,
            "predicted_net_cashflow_inr": str(ov.cashflow.predicted_net_cashflow) if ov.cashflow.predicted_net_cashflow is not None else None,
            "projected_closing_balance_inr": str(ov.cashflow.projected_closing_balance) if ov.cashflow.projected_closing_balance is not None else None,
            "expected_monthly_savings_inr": str(ov.savings.expected_monthly_savings) if ov.savings.expected_monthly_savings is not None else None,
            "assumptions": ov.forecast.assumptions,
            "risks": [{"title": r.title, "description": r.description, "severity": r.severity} for r in ov.risks[:4]],
            "insights": [{"title": i.title, "description": i.description} for i in ins_list.items[:4]],
            "open_anomalies": [{"category": a.category_name, "explanation": a.explanation} for a in anom_list.items[:3]],
        },
        evidence,
    )


def calculate_loan_emi_details(
    *,
    principal_inr: Decimal | float | int,
    annual_interest_rate_pct: Decimal | float | int,
    tenure_months: int,
    loan_type: str = "loan",
) -> dict[str, Any]:
    """Deterministic Loan EMI using Finance AI's `emi_engine.calculate_emi_summary`."""
    p = quantize_inr(Decimal(str(principal_inr)))
    rate = Decimal(str(annual_interest_rate_pct))
    n = int(tenure_months)
    emi, total_interest, total_repayment, assumptions = calculate_emi_summary(
        principal=p,
        annual_interest_rate=rate,
        tenure_installments=n,
        emi_frequency="monthly",
        calculation_method="reducing_balance",
    )
    with localcontext() as ctx:
        ctx.prec = 16
        r_monthly = rate / Decimal("100") / Decimal("12")
    return {
        "evidence_category": "CALCULATED_RESULT",
        "calculation_type": "loan_emi",
        "loan_type": loan_type,
        "formula": "EMI = P * r * (1+r)^n / ((1+r)^n - 1)",
        "inputs": {
            "principal_inr": str(p),
            "annual_interest_rate_pct": str(rate),
            "monthly_interest_rate_decimal": f"{r_monthly:.8f}",
            "tenure_months": n,
        },
        "outputs": {
            "monthly_emi_inr": str(emi),
            "total_interest_inr": str(total_interest),
            "total_repayment_inr": str(total_repayment),
        },
        "assumptions": assumptions,
    }


def calculate_compound_interest_details(
    *,
    principal_inr: Decimal | float | int,
    annual_rate_pct: Decimal | float | int,
    years: Decimal | float | int,
    compounding_per_year: int = 1,
) -> dict[str, Any]:
    p = quantize_inr(Decimal(str(principal_inr)))
    rate = Decimal(str(annual_rate_pct))
    t = Decimal(str(years))
    n = max(1, int(compounding_per_year))
    with localcontext() as ctx:
        ctx.prec = 28
        r = rate / Decimal("100")
        exponents = n * t
        final_val = quantize_inr(p * ((Decimal("1") + r / Decimal(n)) ** exponents))
    total_int = quantize_inr(final_val - p)
    return {
        "evidence_category": "CALCULATED_RESULT",
        "calculation_type": "compound_interest",
        "formula": "A = P * (1 + r/n)^(n*t)",
        "inputs": {
            "principal_inr": str(p),
            "annual_rate_pct": str(rate),
            "years": str(t),
            "compounding_per_year": n,
        },
        "outputs": {
            "final_amount_inr": str(final_val),
            "total_interest_inr": str(total_int),
        },
    }


def calculate_simple_interest_details(
    *,
    principal_inr: Decimal | float | int,
    annual_rate_pct: Decimal | float | int,
    years: Decimal | float | int,
) -> dict[str, Any]:
    p = quantize_inr(Decimal(str(principal_inr)))
    rate = Decimal(str(annual_rate_pct))
    t = Decimal(str(years))
    si = quantize_inr(p * rate * t / Decimal("100"))
    return {
        "evidence_category": "CALCULATED_RESULT",
        "calculation_type": "simple_interest",
        "formula": "SI = P * R * T / 100",
        "inputs": {"principal_inr": str(p), "annual_rate_pct": str(rate), "years": str(t)},
        "outputs": {"simple_interest_inr": str(si), "total_amount_inr": str(quantize_inr(p + si))},
    }


def calculate_sip_projection_details(
    *,
    monthly_investment_inr: Decimal | float | int,
    expected_annual_return_pct: Decimal | float | int,
    years: int,
) -> dict[str, Any]:
    pmt = quantize_inr(Decimal(str(monthly_investment_inr)))
    rate = Decimal(str(expected_annual_return_pct))
    months = max(1, int(years) * 12)
    with localcontext() as ctx:
        ctx.prec = 28
        i = rate / Decimal("100") / Decimal("12")
        if i == Decimal("0"):
            fv = quantize_inr(pmt * Decimal(months))
        else:
            factor = ((Decimal("1") + i) ** months - Decimal("1")) / i
            fv = quantize_inr(pmt * factor * (Decimal("1") + i))
    invested = quantize_inr(pmt * Decimal(months))
    gains = quantize_inr(fv - invested)
    return {
        "evidence_category": "ESTIMATE",
        "calculation_type": "sip_projection",
        "formula": "FV = P * [((1+i)^n - 1) / i] * (1+i)",
        "inputs": {
            "monthly_investment_inr": str(pmt),
            "expected_annual_return_pct": str(rate),
            "tenure_months": months,
        },
        "outputs": {
            "total_invested_inr": str(invested),
            "estimated_returns_inr": str(gains),
            "projected_corpus_inr": str(fv),
        },
        "disclaimer": "Projection assumes a constant hypothetical return rate; market-linked mutual fund returns are not guaranteed.",
    }


def compute_loan_affordability_assessment(
    *,
    balances: dict[str, Any] | None,
    spending: dict[str, Any] | None,
    loans: dict[str, Any] | None,
    commitments: dict[str, Any] | None,
    proposed_emi_inr: Decimal | None,
    target_principal_inr: Decimal | None,
) -> dict[str, Any]:
    """
    Deterministic loan/purchase affordability analysis distinguishing liquid balance from
    monthly cashflow capacity and avoiding double-counting monthly expenses vs upcoming bills.
    """
    liquid = Decimal(str((balances or {}).get("liquid_balance_inr") or "0.00"))
    income = Decimal(str((spending or {}).get("total_income_inr") or "0.00"))
    expenses = Decimal(str((spending or {}).get("overall_period_expense_inr") or (spending or {}).get("total_expense_inr") or "0.00"))
    existing_emis = Decimal(str((loans or {}).get("total_monthly_emi_inr") or "0.00"))
    confirmed_comm = Decimal(str((commitments or {}).get("confirmed_total_inr") or "0.00"))

    missing_data: list[str] = []
    if (balances or {}).get("account_count", 0) == 0:
        missing_data.append("No active bank/cash accounts recorded.")
    if income <= Decimal("0.00"):
        missing_data.append("No verified monthly income inflows recorded in the last 30 days.")
    if expenses <= Decimal("0.00"):
        missing_data.append("No verified monthly expense transactions recorded in the last 30 days.")

    monthly_surplus_before_proposed = quantize_inr(income - expenses - existing_emis)
    proposed = quantize_inr(proposed_emi_inr) if proposed_emi_inr is not None else None
    surplus_after_proposed = (
        quantize_inr(monthly_surplus_before_proposed - proposed) if proposed is not None else None
    )

    foir_pct: str | None = None
    if income > Decimal("0.00") and proposed is not None:
        foir_pct = str(
            (((existing_emis + proposed) / income) * Decimal("100")).quantize(
                Decimal("0.1"), rounding=ROUND_HALF_UP
            )
        )
    elif income > Decimal("0.00") and existing_emis > Decimal("0.00"):
        foir_pct = str(
            ((existing_emis / income) * Decimal("100")).quantize(
                Decimal("0.1"), rounding=ROUND_HALF_UP
            )
        )

    emergency_months: str | None = None
    if expenses > Decimal("0.00"):
        emergency_months = str(
            (liquid / expenses).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)
        )

    suggested_down_payment_20pct = (
        quantize_inr(target_principal_inr * Decimal("0.20"))
        if target_principal_inr is not None
        else None
    )

    return {
        "evidence_category": "ESTIMATE",
        "liquid_balance_inr": str(quantize_inr(liquid)),
        "monthly_income_inr": str(quantize_inr(income)),
        "monthly_expenses_inr": str(quantize_inr(expenses)),
        "existing_monthly_emi_inr": str(quantize_inr(existing_emis)),
        "upcoming_30d_confirmed_commitments_inr": str(quantize_inr(confirmed_comm)),
        "monthly_disposable_surplus_before_new_emi_inr": str(monthly_surplus_before_proposed),
        "proposed_monthly_emi_inr": str(proposed) if proposed is not None else None,
        "monthly_disposable_surplus_after_new_emi_inr": str(surplus_after_proposed)
        if surplus_after_proposed is not None
        else None,
        "estimated_foir_pct": foir_pct,
        "emergency_reserve_months": emergency_months,
        "illustrative_20pct_down_payment_inr": str(suggested_down_payment_20pct)
        if suggested_down_payment_20pct is not None
        else None,
        "missing_data": missing_data,
        "disclaimer": (
            "Liquid balance is a one-time cash reserve, NOT monthly repayment capacity. "
            "Upcoming 30-day obligations are shown separately and should not be double-counted with recurring monthly expenses. "
            "This estimate does NOT represent a bank lending decision or loan approval guarantee."
        ),
    }
