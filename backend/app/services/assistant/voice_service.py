import datetime as dt
import os
import re
import shutil
import subprocess
import tempfile
from decimal import Decimal, InvalidOperation

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.models.user import User
from app.repositories.forecasting.forecast_repository import ForecastRepository
from app.repositories.intelligence.intelligence_repository import IntelligenceRepository
from app.schemas.assistant import VoiceExpenseDraftResponse
from app.services.ai.categorization_service import EXPENSE_KEYWORD_RULES, INCOME_KEYWORD_RULES
from app.services.ai.groq_provider import GroqAiProvider
from app.services.ai.merchant_intelligence import normalize_merchant_text
from app.services.bills.status_engine import resolve_user_today

_AMOUNT_RE = re.compile(
    r"(?:₹|rs\.?|inr|rupees?)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)|([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:rs\.?|inr|rupees?)",
    re.I,
)
_FALLBACK_NUM_RE = re.compile(r"\b([0-9]+(?:\.[0-9]{1,2})?)\b")

_SYNONYMS: dict[str, str] = {
    "lunch": "Food & Dining",
    "dinner": "Food & Dining",
    "breakfast": "Food & Dining",
    "snacks": "Food & Dining",
    "food": "Food & Dining",
    "cab": "Transportation",
    "petrol": "Transportation",
    "fuel": "Transportation",
    "auto": "Transportation",
    "groceries": "Groceries",
    "grocery": "Groceries",
    "electricity": "Utilities & Bills",
    "recharge": "Utilities & Bills",
    "medicine": "Healthcare",
    "pharmacy": "Healthcare",
}


def _match_active_account_strict(text: str, accounts: list) -> object | None:
    """Match a single unambiguous active FinancialAccount from natural user text; never guess."""
    lower = (text or "").lower()
    for acc in accounts:
        if acc.name.lower() in lower:
            return acc

    stopwords = {
        "bank",
        "account",
        "savings",
        "current",
        "card",
        "wallet",
        "personal",
        "main",
        "primary",
        "the",
        "and",
        "for",
        "of",
    }
    scored_matches: list[tuple[int, object]] = []
    for acc in accounts:
        tokens = [
            t
            for t in re.split(r"[^a-z0-9]+", acc.name.lower())
            if len(t) >= 3 and t not in stopwords
        ]
        hits = sum(1 for tok in tokens if re.search(rf"\b{re.escape(tok)}\b", lower))
        if hits > 0:
            scored_matches.append((hits, acc))
    if scored_matches:
        max_hits = max(h for h, _ in scored_matches)
        top_matches = [acc for h, acc in scored_matches if h == max_hits]
        if len(top_matches) == 1:
            return top_matches[0]
        return None

    if re.search(r"\bcash\b", lower):
        cash_matches = [a for a in accounts if a.account_type == "cash" or "cash" in a.name.lower()]
        if len(cash_matches) == 1:
            return cash_matches[0]
    return None


def _clean_transaction_description(
    text: str, date_spans: list[tuple[int, int]] | None, matched_acc: object | None, fallback: str
) -> str:
    masked = text
    if date_spans:
        chars = list(masked)
        for s, e in date_spans:
            for idx in range(max(0, s), min(len(chars), e)):
                chars[idx] = " "
        masked = "".join(chars)
    masked = _AMOUNT_RE.sub(" ", masked)
    masked = re.sub(r"\b\d{1,5}(?:\.\d{1,2})?\b", " ", masked)
    if matched_acc is not None and getattr(matched_acc, "name", None):
        masked = re.sub(re.escape(str(matched_acc.name)), " ", masked, flags=re.I)
        for tok in re.split(r"[^a-z0-9]+", str(matched_acc.name).lower()):
            if len(tok) >= 3:
                masked = re.sub(rf"\b{re.escape(tok)}\b", " ", masked, flags=re.I)
    masked = re.sub(
        r"\b(?:hey|hi|hello|please|i|i've|ive|have|spent|paid|bought|purchased|received|earned|got|"
        r"record|log|add|create|save|put|it|this|that|in|into|to|on|at|of|for|from|via|using|with|"
        r"my|the|a|an|so|cash|bank|account|transactions?|expenses?|incomes?|rupees?|inr|rs\.?|"
        r"today|tomorrow|yesterday|next\s+week|next\s+month)\b",
        " ",
        masked,
        flags=re.I,
    )
    cleaned = re.sub(r"\s+", " ", masked).strip(" .,:-!?")
    if not cleaned:
        return fallback
    return cleaned[:200].title() if len(cleaned.split()) <= 3 else cleaned[:200]


def _parse_transaction_details(
    db: Session, user: User, text: str
) -> tuple[VoiceExpenseDraftResponse, bool, list[str]]:
    lower = text.lower()
    fc_repo = ForecastRepository()
    intel_repo = IntelligenceRepository()

    tz = fc_repo.get_user_timezone(db, user.id)
    today = resolve_user_today(tz)

    parsed_date, has_explicit_date, date_spans = _extract_date_with_spans(text, today)
    tx_date = parsed_date if has_explicit_date else today

    tx_type = (
        "income"
        if any(k in lower for k in ("received salary", "got paid", "income", "refund received", "cashback", "earned", "salary credited"))
        else "expense"
    )

    amount = _extract_amount(text, date_spans)

    categories = intel_repo.list_available_categories(db, user.id)
    cat_by_name = {c.name.lower(): c for c in categories if c.category_type == tx_type}
    matched_cat = None

    for kw, target_cat_name in _SYNONYMS.items():
        if kw in lower and target_cat_name.lower() in cat_by_name:
            matched_cat = cat_by_name[target_cat_name.lower()]
            break

    if matched_cat is None:
        rules = INCOME_KEYWORD_RULES if tx_type == "income" else EXPENSE_KEYWORD_RULES
        for cat_name, kws, _ in rules:
            if any(kw in lower for kw in kws) and cat_name.lower() in cat_by_name:
                matched_cat = cat_by_name[cat_name.lower()]
                break

    accounts = fc_repo.list_active_accounts(db, user.id)
    matched_acc = _match_active_account_strict(text, accounts)
    cleaned_desc = _clean_transaction_description(
        text, date_spans, matched_acc, matched_cat.name if matched_cat else text[:120]
    )

    norm_merch = normalize_merchant_text(text, cleaned_desc)
    merchant_payee = (
        norm_merch.normalized_name if norm_merch.canonical_key != "unknown_merchant" else None
    )

    missing_fields: list[str] = []
    if amount is None:
        missing_fields.append("amount")
    if matched_acc is None:
        missing_fields.append("account_id")
    if matched_cat is None:
        missing_fields.append("category_id")

    resp = VoiceExpenseDraftResponse(
        transcript=text,
        transaction_type=tx_type,
        amount=amount,
        currency="INR",
        category_id=matched_cat.id if matched_cat else None,
        category_name=matched_cat.name if matched_cat else None,
        account_id=matched_acc.id if matched_acc else None,
        account_name=matched_acc.name if matched_acc else None,
        description=cleaned_desc[:200],
        merchant_payee=merchant_payee,
        transaction_date=tx_date,
        missing_fields=missing_fields,
        requires_user_confirmation=True,
        notes="Voice draft requires explicit review and Save Transaction confirmation.",
    )
    return resp, has_explicit_date, [a.name for a in accounts]


def parse_voice_expense_transcript(
    db: Session, user: User, transcript: str
) -> VoiceExpenseDraftResponse:
    """
    Parse spoken financial transcript into an editable expense/income draft without ever
    creating or modifying FinancialTransaction records directly.
    Leaves ambiguous/missing fields explicit in missing_fields for user review.
    """
    resp, _, _ = _parse_transaction_details(db, user, (transcript or "").strip())
    return resp


_BILL_CATEGORY_KEYWORDS: list[tuple[str, tuple[str, ...]]] = [
    ("electricity", ("electricity", "electric", "power bill", "bescom", "mahadiscom", "tata power", "eb bill")),
    ("water", ("water", "jal board", "bwssb")),
    ("gas", ("gas", "piped gas", "lpg", "cylinder", "indane", "hp gas", "bharat gas")),
    ("internet", ("internet", "broadband", "wifi", "wi-fi", "fiber", "airtel xstream", "jiofiber", "act fibernet")),
    ("mobile_postpaid", ("postpaid", "mobile bill", "phone bill")),
    ("mobile_recharge", ("recharge", "prepaid")),
    ("rent", ("rent", "house rent", "pg rent", "lease")),
    ("insurance", ("insurance", "lic", "health policy", "car insurance")),
    ("loan_emi", ("emi", "loan payment", "home loan", "car loan")),
    ("credit_card", ("credit card", "card bill")),
    ("maintenance", ("maintenance", "society", "hoa")),
]

_ACTION_CREATE_VERBS = re.compile(
    r"\b(?:add|create|log|record|schedule|set\s+up|remind(?:\s+me)?\s+to\s+pay|paid|spent|bought|purchased|received)\b",
    re.I,
)
_ACTION_EDIT_VERBS = re.compile(
    r"\b(?:edit|update|change|modify|reschedule|move|extend|rename|enable|disable|turn\s+(?:on|off)|"
    r"set\s+(?:the\s+)?(?:due\s+date|renewal|reminder|reminders|date|note|notes|amount|price)|"
    r"add\s+(?:a\s+)?(?:note|notes|reminder|reminders))\b",
    re.I,
)

_MONTH_MAP: dict[str, int] = {
    "jan": 1, "january": 1,
    "feb": 2, "february": 2,
    "mar": 3, "march": 3,
    "apr": 4, "april": 4,
    "may": 5,
    "jun": 6, "june": 6,
    "jul": 7, "july": 7,
    "aug": 8, "august": 8,
    "sep": 9, "sept": 9, "september": 9,
    "oct": 10, "october": 10,
    "nov": 11, "november": 11,
    "dec": 12, "december": 12,
}
_MONTH_NAMES_PATTERN = (
    r"january|jan|february|feb|march|mar|april|apr|may|june|jun|"
    r"july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec"
)
_DMY_MONTH_RE = re.compile(
    rf"\b(\d{{1,2}})(?:st|nd|rd|th)?\s+(?:of\s+)?({_MONTH_NAMES_PATTERN})(?:\s*,?\s*(20\d{{2}}))?\b",
    re.I,
)
_MDY_MONTH_RE = re.compile(
    rf"\b({_MONTH_NAMES_PATTERN})\s+(\d{{1,2}})(?:st|nd|rd|th)?(?:\s*,?\s*(20\d{{2}}))?\b",
    re.I,
)
_SLASH_DATE_RE = re.compile(r"\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2})\b")


def _extract_date_with_spans(
    text: str, today: dt.date
) -> tuple[dt.date, bool, list[tuple[int, int]]]:
    spans: list[tuple[int, int]] = []

    m_iso = re.search(r"\b(20\d{2}-\d{2}-\d{2})\b", text, re.I)
    if m_iso:
        try:
            d = dt.date.fromisoformat(m_iso.group(1))
            spans.append(m_iso.span())
            return d, True, spans
        except ValueError:
            pass

    m_dmy = _DMY_MONTH_RE.search(text)
    if m_dmy:
        day = int(m_dmy.group(1))
        mon = _MONTH_MAP.get(m_dmy.group(2).lower(), 0)
        yr = int(m_dmy.group(3)) if m_dmy.group(3) else today.year
        if 1 <= mon <= 12:
            try:
                cand = dt.date(yr, mon, day)
                if not m_dmy.group(3) and cand < today - dt.timedelta(days=30):
                    cand = dt.date(yr + 1, mon, day)
                spans.append(m_dmy.span())
                return cand, True, spans
            except ValueError:
                pass

    m_mdy = _MDY_MONTH_RE.search(text)
    if m_mdy:
        mon = _MONTH_MAP.get(m_mdy.group(1).lower(), 0)
        day = int(m_mdy.group(2))
        yr = int(m_mdy.group(3)) if m_mdy.group(3) else today.year
        if 1 <= mon <= 12:
            try:
                cand = dt.date(yr, mon, day)
                if not m_mdy.group(3) and cand < today - dt.timedelta(days=30):
                    cand = dt.date(yr + 1, mon, day)
                spans.append(m_mdy.span())
                return cand, True, spans
            except ValueError:
                pass

    m_slash = _SLASH_DATE_RE.search(text)
    if m_slash:
        day, mon, yr = int(m_slash.group(1)), int(m_slash.group(2)), int(m_slash.group(3))
        if 1 <= mon <= 12:
            try:
                spans.append(m_slash.span())
                return dt.date(yr, mon, day), True, spans
            except ValueError:
                pass

    lower = text.lower()
    if "today" in lower:
        return today, True, spans
    if "tomorrow" in lower:
        return today + dt.timedelta(days=1), True, spans
    if "yesterday" in lower:
        return today - dt.timedelta(days=1), True, spans
    if "next week" in lower:
        return today + dt.timedelta(days=7), True, spans
    if "next month" in lower:
        return today + dt.timedelta(days=30), True, spans
    m_days = re.search(r"\bin\s+(\d{1,3})\s+days?\b", lower)
    if m_days:
        spans.append(m_days.span())
        return today + dt.timedelta(days=min(int(m_days.group(1)), 365)), True, spans
    m_weeks = re.search(r"\bin\s+(\d{1,2})\s+weeks?\b", lower)
    if m_weeks:
        spans.append(m_weeks.span())
        return today + dt.timedelta(days=min(int(m_weeks.group(1)) * 7, 365)), True, spans
    return today + dt.timedelta(days=7), False, spans


def _extract_relative_date(text: str, today: dt.date) -> tuple[dt.date, bool]:
    d, has_explicit, _ = _extract_date_with_spans(text, today)
    return d, has_explicit


def _extract_reminder_config(text: str) -> tuple[bool | None, list[int] | None]:
    lower = text.lower()
    if re.search(r"\b(?:no|disable|turn\s+off|remove|without)\s+reminders?\b|\breminders?\s+off\b", lower):
        return False, []
    offsets: set[int] = set()
    for m in re.finditer(r"\b(\d{1,2})\s*(?:days?|d)\s+before\b", lower):
        val = int(m.group(1))
        if 0 <= val <= 60:
            offsets.add(val)
    if re.search(
        r"\b(?:on[\s-]+(?:the\s+)?(?:due\s+)?date|same[\s-]+day)\b(?:\s+reminders?)?|\breminders?\s+(?:on[\s-]+(?:the\s+)?(?:due\s+)?date|same[\s-]+day)\b",
        lower,
    ):
        offsets.add(0)
    if offsets:
        return True, sorted(offsets, reverse=True)
    if re.search(r"\b(?:with\s+|enable\s+|turn\s+on\s+|set\s+)?reminders?\b|\bremind\s+me\b", lower):
        return True, None
    return None, None


def _extract_note_text(text: str) -> str | None:
    patterns = (
        r"""\b(?:with\s+|add\s+(?:a\s+)?)?notes?(?:\s+as|\s+to)?\s*[:=-]\s*['"]?([^'";\n]+)['"]?""",
        r"""\b(?:add\s+(?:a\s+)?note|with\s+note)\s+['"]([^'"]+)['"]""",
        r"""\b(?:add\s+(?:a\s+)?note|with\s+note)\s+(.+?)(?:\s+(?:to\s+my|for\s+my|on\s+my|with\s+.*reminder|due\s+date|$))""",
    )
    for pat in patterns:
        m = re.search(pat, text, re.I)
        if m:
            val = m.group(1).strip(" .,'\"")
            if val:
                return val[:240]
    return None


def _extract_amount(text: str, date_spans: list[tuple[int, int]] | None = None) -> Decimal | None:
    masked = text
    if date_spans:
        chars = list(masked)
        for s, e in date_spans:
            for idx in range(max(0, s), min(len(chars), e)):
                chars[idx] = " "
        masked = "".join(chars)
    masked = re.sub(r"\b\d{1,2}\s*(?:days?|d|weeks?)\s+before\b", " ", masked, flags=re.I)

    m = _AMOUNT_RE.search(masked)
    if m:
        raw_num = (m.group(1) or m.group(2) or "").replace(",", "")
        try:
            cand = Decimal(raw_num)
            if cand > Decimal("0"):
                return cand.quantize(Decimal("0.01"))
        except InvalidOperation:
            pass
    for m2 in _FALLBACK_NUM_RE.finditer(masked):
        try:
            cand = Decimal(m2.group(1))
            if cand > Decimal("0"):
                return cand.quantize(Decimal("0.01"))
        except InvalidOperation:
            pass
    return None


def _format_reminder_label(enabled: bool | None, days: list[int] | None) -> str | None:
    if enabled is False:
        return "reminders off"
    if days:
        parts = ["same day" if d == 0 else f"{d}d before" for d in sorted(set(days), reverse=True)]
        return "reminder: " + ", ".join(parts)
    if enabled is True:
        return "reminders on"
    return None


def _try_parse_edit_action_draft(
    db: Session, user: User, text: str, today: dt.date
) -> dict | None:
    lower = text.lower()
    if not _ACTION_EDIT_VERBS.search(lower):
        return None
    # If explicitly creating a brand new record ("add a electricity bill of 600..."), handle in create branch
    if re.match(r"^\s*(?:please\s+)?(?:add|create|schedule|record|log)\s+(?:a|an|new)\b", lower) and not re.search(
        r"\b(?:note|notes|reminder|reminders)\s+(?:to|for|on)\b", lower
    ):
        return None

    from sqlalchemy import select

    from app.models.bills import Bill
    from app.models.finance import FinancialTransaction
    from app.models.subscriptions import Subscription

    parsed_date, has_explicit_date, date_spans = _extract_date_with_spans(text, today)
    rem_enabled, rem_days = _extract_reminder_config(text)
    note_text = _extract_note_text(text)
    mentions_amount = bool(
        re.search(r"\b(?:amount|price|cost|rs\.?|inr|₹)\b", lower)
    )
    extracted_amt = _extract_amount(text, date_spans) if mentions_amount else None

    has_any_change = bool(
        has_explicit_date
        or rem_enabled is not None
        or rem_days is not None
        or note_text is not None
        or extracted_amt is not None
    )
    if not has_any_change:
        return None

    # 1. Match existing Subscription if named or explicitly referenced
    subs = db.scalars(
        select(Subscription)
        .where(Subscription.user_id == user.id, Subscription.status != "archived")
        .order_by(Subscription.updated_at.desc())
    ).all()
    matched_sub = None
    best_sub_score = 0
    for s in subs:
        s_name = (s.subscription_name or "").lower().strip()
        p_name = (s.provider_name or "").lower().strip()
        if s_name and s_name in lower and len(s_name) > best_sub_score:
            matched_sub = s
            best_sub_score = len(s_name)
        elif p_name and p_name in lower and len(p_name) > best_sub_score:
            matched_sub = s
            best_sub_score = len(p_name)

    if matched_sub and ("bill" not in lower or matched_sub.subscription_name.lower() in lower):
        return {
            "action_type": "update_subscription",
            "execution_status": "pending_confirmation",
            "target_id": str(matched_sub.id),
            "subscription_name": matched_sub.subscription_name,
            "next_renewal_date": parsed_date.isoformat() if has_explicit_date else None,
            "amount": str(extracted_amt) if extracted_amt is not None else None,
            "notes": note_text,
            "reminder_enabled": rem_enabled,
            "reminder_days_before": rem_days,
            "requires_user_confirmation": True,
        }

    # 2. Match existing Bill if named, bill keyword, or category matches
    bills = db.scalars(
        select(Bill)
        .where(Bill.user_id == user.id, Bill.stored_status != "archived")
        .order_by(Bill.due_date.asc())
    ).all()
    matched_bill = None
    best_bill_score = 0
    for b in bills:
        b_name = (b.bill_name or "").lower().strip()
        p_name = (b.provider_name or "").lower().strip()
        cat_name = (b.bill_category or "").replace("_", " ").lower()
        if b_name and b_name in lower and len(b_name) > best_bill_score:
            matched_bill = b
            best_bill_score = len(b_name)
        elif p_name and p_name in lower and len(p_name) > best_bill_score:
            matched_bill = b
            best_bill_score = len(p_name)
        elif cat_name and cat_name in lower and len(cat_name) > best_bill_score:
            matched_bill = b
            best_bill_score = len(cat_name)
    if matched_bill is None and "bill" in lower and len(bills) == 1:
        matched_bill = bills[0]

    if matched_bill and "transaction" not in lower:
        return {
            "action_type": "update_bill",
            "execution_status": "pending_confirmation",
            "target_id": str(matched_bill.id),
            "bill_name": matched_bill.bill_name,
            "due_date": parsed_date.isoformat() if has_explicit_date else None,
            "expected_amount": str(extracted_amt) if extracted_amt is not None else None,
            "description": note_text,
            "reminder_enabled": rem_enabled,
            "reminder_days_before": rem_days,
            "requires_user_confirmation": True,
        }

    # 3. Match recent Transaction if referenced
    txs = db.scalars(
        select(FinancialTransaction)
        .where(FinancialTransaction.user_id == user.id)
        .order_by(FinancialTransaction.transaction_date.desc(), FinancialTransaction.created_at.desc())
        .limit(40)
    ).all()
    matched_tx = None
    if re.search(r"\b(?:last|latest|recent)\s+transaction\b", lower) and txs:
        matched_tx = txs[0]
    else:
        best_tx_score = 0
        for t in txs:
            desc_l = (t.description or "").lower().strip()
            merch_l = (t.merchant_payee or "").lower().strip()
            if merch_l and len(merch_l) >= 3 and merch_l in lower and len(merch_l) > best_tx_score:
                matched_tx = t
                best_tx_score = len(merch_l)
            elif desc_l and len(desc_l) >= 4 and desc_l in lower and len(desc_l) > best_tx_score:
                matched_tx = t
                best_tx_score = len(desc_l)

    if matched_tx and ("transaction" in lower or note_text is not None or has_explicit_date or extracted_amt is not None):
        return {
            "action_type": "update_transaction",
            "execution_status": "pending_confirmation",
            "target_id": str(matched_tx.id),
            "description": matched_tx.description,
            "transaction_date": parsed_date.isoformat() if has_explicit_date else None,
            "amount": str(extracted_amt) if extracted_amt is not None else None,
            "notes": note_text,
            "requires_user_confirmation": True,
        }

    return None


def try_parse_chat_action_draft(
    db: Session, user: User, message: str
) -> dict | None:
    """
    Detect explicit user requests in chat to create OR update a Bill, Subscription, or Transaction,
    returning a structured draft_action dict without mutating DB state prematurely.
    """
    text = (message or "").strip()
    lower = text.lower()
    if not text:
        return None

    # Ignore analytical/question prompts like "How much did I spend..." or "Should I add..."
    if text.endswith("?") or re.match(r"^(?:how|what|why|when|should|can\s+you\s+explain)\b", lower):
        return None

    fc_repo = ForecastRepository()
    tz = fc_repo.get_user_timezone(db, user.id)
    today = resolve_user_today(tz)

    edit_draft = _try_parse_edit_action_draft(db, user, text, today)
    if edit_draft is not None:
        return edit_draft

    parsed_date, has_explicit_date, date_spans = _extract_date_with_spans(text, today)

    is_terse_tx = bool(
        not _ACTION_CREATE_VERBS.search(lower)
        and len(text.split()) <= 10
        and "?" not in text
        and _extract_amount(text, date_spans) is not None
        and (
            has_explicit_date
            or _match_active_account_strict(text, fc_repo.list_active_accounts(db, user.id)) is not None
        )
        and not re.search(
            r"\b(?:loan|emi|sip|interest|tax|balance|budget|goal|forecast|invest|what|how|can|why|when)\b",
            lower,
        )
    )
    if not _ACTION_CREATE_VERBS.search(lower) and not is_terse_tx:
        return None
    rem_enabled, rem_days = _extract_reminder_config(text)
    note_text = _extract_note_text(text)

    is_bill_intent = bool(
        re.search(r"\b(?:bill|due|electricity|water\s+bill|gas\s+bill|internet\s+bill|broadband|wifi\s+bill|postpaid|rent\s+due|remind\s+me\s+to\s+pay)\b", lower)
    )
    if is_bill_intent and not re.search(r"\b(?:spent|paid|bought|purchased)\b", lower):
        amount = _extract_amount(text, date_spans)

        bill_category = "other"
        for cat, kws in _BILL_CATEGORY_KEYWORDS:
            if any(k in lower for k in kws):
                bill_category = cat
                break

        cat_titles = {
            "electricity": "Electricity Bill",
            "water": "Water Bill",
            "gas": "Gas Bill",
            "internet": "Internet / Broadband Bill",
            "mobile_postpaid": "Mobile Postpaid Bill",
            "mobile_recharge": "Mobile Recharge",
            "rent": "Rent Bill",
            "insurance": "Insurance Premium",
            "loan_emi": "Loan EMI",
            "credit_card": "Credit Card Bill",
            "maintenance": "Maintenance Bill",
            "other": "Utility / Scheduled Bill",
        }
        bill_name = cat_titles[bill_category]
        bill_type = "recurring" if any(k in lower for k in ("every month", "monthly", "recurring", "weekly", "yearly")) else "one_time"
        frequency = None
        if bill_type == "recurring":
            if "weekly" in lower:
                frequency = "weekly"
            elif "yearly" in lower or "annual" in lower:
                frequency = "yearly"
            else:
                frequency = "monthly"

        missing: list[str] = []
        if amount is None:
            missing.append("expected_amount")
        if not has_explicit_date:
            missing.append("due_date")

        return {
            "action_type": "create_bill",
            "execution_status": "pending_confirmation",
            "bill_name": bill_name,
            "bill_category": bill_category,
            "provider_name": None,
            "bill_type": bill_type,
            "frequency": frequency,
            "expected_amount": str(amount) if amount is not None else None,
            "currency": "INR",
            "due_date": parsed_date.isoformat() if has_explicit_date else None,
            "description": note_text or text[:240],
            "reminder_enabled": rem_enabled if rem_enabled is not None else True,
            "reminder_days_before": rem_days if rem_days is not None else [7, 3, 1, 0],
            "missing_fields": missing,
            "requires_user_confirmation": True,
        }

    # Check OTT / recurring Subscription intent
    ott_catalog: list[tuple[str, str, str]] = [
        ("netflix", "Netflix", "ott_streaming"),
        ("amazon prime", "Amazon Prime Video", "ott_streaming"),
        ("prime video", "Amazon Prime Video", "ott_streaming"),
        ("hotstar", "Disney+ Hotstar", "ott_streaming"),
        ("disney", "Disney+ Hotstar", "ott_streaming"),
        ("sonyliv", "SonyLIV", "ott_streaming"),
        ("sony liv", "SonyLIV", "ott_streaming"),
        ("zee5", "ZEE5", "ott_streaming"),
        ("jiocinema", "JioCinema", "ott_streaming"),
        ("jio cinema", "JioCinema", "ott_streaming"),
        ("youtube premium", "YouTube Premium", "ott_streaming"),
        ("spotify", "Spotify", "music"),
        ("apple music", "Apple Music", "music"),
        ("icloud", "iCloud Storage", "cloud_storage"),
        ("google one", "Google One", "cloud_storage"),
        ("chatgpt", "ChatGPT Plus", "software_saas"),
        ("swiggy one", "Swiggy One", "delivery_membership"),
        ("zomato gold", "Zomato Gold", "delivery_membership"),
        ("gym", "Gym Membership", "fitness"),
    ]
    matched_ott = next((item for item in ott_catalog if item[0] in lower), None)
    is_sub_intent = bool(
        matched_ott
        or re.search(r"\b(?:ott|subscription|subscribe|streaming|plan|membership)\b", lower)
    )
    if is_sub_intent and not re.search(r"\b(?:spent|paid|bought|purchased)\b", lower):
        amount = _extract_amount(text, date_spans)
        sub_name = matched_ott[1] if matched_ott else "OTT Subscription"
        sub_cat = matched_ott[2] if matched_ott else "ott_streaming"
        billing_frequency = "monthly"
        if "yearly" in lower or "annual" in lower or "per year" in lower:
            billing_frequency = "yearly"
        elif "quarterly" in lower:
            billing_frequency = "quarterly"
        elif "weekly" in lower or "per week" in lower:
            billing_frequency = "weekly"
        elif "half yearly" in lower or "6 months" in lower:
            billing_frequency = "half_yearly"

        from app.services.subscriptions.subscription_math import advance_subscription_renewal

        next_renewal = (
            parsed_date
            if has_explicit_date
            else advance_subscription_renewal(today, billing_frequency, today.day)
        )
        missing = ["amount"] if amount is None else []

        return {
            "action_type": "create_subscription",
            "execution_status": "pending_confirmation",
            "subscription_name": sub_name,
            "provider_name": sub_name,
            "category": sub_cat,
            "amount": str(amount) if amount is not None else None,
            "currency": "INR",
            "billing_frequency": billing_frequency,
            "start_date": today.isoformat(),
            "next_renewal_date": next_renewal.isoformat(),
            "description": text[:240],
            "notes": note_text,
            "reminder_enabled": rem_enabled if rem_enabled is not None else True,
            "reminder_days_before": rem_days if rem_days is not None else [7, 3, 1, 0],
            "missing_fields": missing,
            "requires_user_confirmation": True,
        }

    # Otherwise check explicit expense/income entry command (including terse typed commands like "rice 1759 yesterday sbi")
    has_tx_trigger = bool(
        re.search(
            r"\b(?:spent|paid|bought|purchased|received|earned|got\s+paid|debited|credited|"
            r"record\s+(?:it|this|an?\s+expense|an?\s+income|an?\s+transaction|in\s+transactions?)|"
            r"in\s+transactions?|add\s+(?:an?\s+)?(?:expense|income|transaction)|"
            r"log\s+(?:an?\s+)?(?:expense|income|transaction)|"
            r"^\s*(?:expense|income|transaction)\b)\b",
            lower,
        )
    )
    if not has_tx_trigger and len(text.split()) <= 10 and "?" not in text:
        amt_quick = _extract_amount(text, date_spans)
        acc_quick = _match_active_account_strict(text, ForecastRepository().list_active_accounts(db, user.id))
        if amt_quick is not None and (has_explicit_date or acc_quick is not None) and not re.search(
            r"\b(?:loan|emi|sip|interest|tax|balance|budget|goal|forecast|invest)\b", lower
        ):
            has_tx_trigger = True

    if has_tx_trigger:
        tx_draft, has_explicit_tx_date, available_accounts = _parse_transaction_details(db, user, text)
        chat_missing = [f for f in tx_draft.missing_fields if f != "category_id"]
        if not has_explicit_tx_date and "transaction_date" not in chat_missing:
            chat_missing.append("transaction_date")
        return {
            "action_type": "create_transaction",
            "execution_status": "pending_confirmation",
            "transcript": tx_draft.transcript,
            "transaction_type": tx_draft.transaction_type,
            "amount": str(tx_draft.amount) if tx_draft.amount is not None else None,
            "currency": tx_draft.currency,
            "category_id": str(tx_draft.category_id) if tx_draft.category_id else None,
            "category_name": tx_draft.category_name,
            "account_id": str(tx_draft.account_id) if tx_draft.account_id else None,
            "account_name": tx_draft.account_name,
            "description": tx_draft.description,
            "merchant_payee": tx_draft.merchant_payee,
            "transaction_date": parsed_date.isoformat() if has_explicit_tx_date else None,
            "notes": note_text,
            "available_account_names": available_accounts,
            "missing_fields": chat_missing,
            "requires_user_confirmation": True,
        }

    return None


def try_merge_followup_draft(
    db: Session, user: User, message: str, history: list
) -> dict | None:
    """
    If the previous assistant turn left a pending draft with missing fields
    and the user answers with missing date/account/amount details (e.g. 'yesterday from SBI'),
    merge those details into the pending draft without creating a brand-new draft.
    """
    text = (message or "").strip()
    if not text or text.endswith("?") or len(text.split()) > 30:
        return None
    last_pending: dict | None = None
    for m in reversed(history or []):
        if getattr(m, "role", None) == "assistant":
            da = getattr(m, "draft_action", None)
            if isinstance(da, dict) and da.get("execution_status") != "executed" and da.get("missing_fields"):
                last_pending = dict(da)
            break
    if not last_pending:
        return None

    fc_repo = ForecastRepository()
    tz = fc_repo.get_user_timezone(db, user.id)
    today = resolve_user_today(tz)
    parsed_date, has_explicit_date, date_spans = _extract_date_with_spans(text, today)
    amt = _extract_amount(text, date_spans)
    accounts = fc_repo.list_active_accounts(db, user.id)
    matched_acc = _match_active_account_strict(text, accounts)
    note_text = _extract_note_text(text)

    lower = text.lower()
    missing = list(last_pending.get("missing_fields") or [])
    # If the user typed a brand-new item/bill/subscription command with its own new amount when amount wasn't missing, treat as new command
    if (
        amt is not None
        and "amount" not in missing
        and "expected_amount" not in missing
        and re.search(r"\b(?:spent|paid|bought|purchased|bill|netflix|spotify|hotstar|prime|subscription)\b", lower)
    ):
        return None

    if not has_explicit_date and amt is None and matched_acc is None and note_text is None:
        return None

    merged = dict(last_pending)
    atype = merged.get("action_type")
    if atype == "create_transaction":
        if has_explicit_date:
            merged["transaction_date"] = parsed_date.isoformat()
            missing = [f for f in missing if f != "transaction_date"]
        if matched_acc is not None:
            merged["account_id"] = str(matched_acc.id)
            merged["account_name"] = matched_acc.name
            missing = [f for f in missing if f != "account_id"]
        if amt is not None:
            merged["amount"] = str(amt)
            missing = [f for f in missing if f != "amount"]
        if note_text:
            merged["notes"] = note_text
    elif atype == "create_bill":
        if has_explicit_date:
            merged["due_date"] = parsed_date.isoformat()
            missing = [f for f in missing if f != "due_date"]
        if amt is not None:
            merged["expected_amount"] = str(amt)
            missing = [f for f in missing if f != "expected_amount"]
        if note_text:
            merged["description"] = note_text
    elif atype == "create_subscription":
        if has_explicit_date:
            merged["next_renewal_date"] = parsed_date.isoformat()
            missing = [f for f in missing if f != "next_renewal_date"]
        if amt is not None:
            merged["amount"] = str(amt)
            missing = [f for f in missing if f != "amount"]
        if note_text:
            merged["notes"] = note_text

    merged["missing_fields"] = missing
    merged["available_account_names"] = [a.name for a in accounts]
    return merged


def execute_chat_action_draft(
    db: Session,
    user: User,
    draft_action: dict,
    *,
    overrides: dict | None = None,
    execution_mode: str = "confirmed",
    raise_on_incomplete: bool = True,
) -> tuple[dict, bool]:
    """
    Execute a structured chat draft action (`create_bill`, `create_subscription`, or `create_transaction`)
    against the authoritative Phase 2/5/6 domain services and return `(updated_draft, was_executed)`.
    Enforces idempotency so an already-executed draft is never duplicated.
    """
    updated = dict(draft_action or {})
    if updated.get("execution_status") == "executed":
        if raise_on_incomplete:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This action has already been saved. Duplicate execution blocked.",
            )
        return updated, False

    if overrides:
        for k, v in overrides.items():
            if v is not None:
                if isinstance(v, list):
                    updated[k] = list(v)
                elif not isinstance(v, (str, bool, int, float)):
                    updated[k] = str(v)
                else:
                    updated[k] = v

    action_type = updated.get("action_type")
    if action_type == "create_bill":
        from app.schemas.bills import BillCreateRequest
        from app.services.bills.bill_service import BillService

        raw_amt = updated.get("expected_amount")
        raw_due = updated.get("due_date")
        if raw_amt is None or Decimal(str(raw_amt)) <= Decimal("0") or not raw_due:
            if raise_on_incomplete:
                raise HTTPException(
                    status_code=400, detail="Valid positive bill amount and due date are required."
                )
            return updated, False

        amt = Decimal(str(raw_amt)).quantize(Decimal("0.01"))
        due = dt.date.fromisoformat(str(raw_due))
        bill_name = str(updated.get("bill_name") or "Scheduled Bill").strip()
        bill_type = str(updated.get("bill_type") or "one_time")
        freq = updated.get("frequency") if bill_type == "recurring" else None
        rem_en = bool(updated.get("reminder_enabled")) if updated.get("reminder_enabled") is not None else True
        rem_days_raw = updated.get("reminder_days_before")
        rem_days = [int(d) for d in rem_days_raw] if isinstance(rem_days_raw, list) and rem_days_raw else [7, 3, 1, 0]

        req = BillCreateRequest(
            bill_name=bill_name,
            bill_category=str(updated.get("bill_category") or "other"),  # type: ignore[arg-type]
            provider_name=updated.get("provider_name") or None,
            description=updated.get("description") or f"Created via AI Assistant: {bill_name}",
            bill_type=bill_type,  # type: ignore[arg-type]
            frequency=freq,  # type: ignore[arg-type]
            is_variable_amount=False,
            expected_amount=amt,
            current_amount=amt,
            currency="INR",
            due_date=due,
            reminder_enabled=rem_en,
            reminder_days_before=rem_days,
        )
        created = BillService().create_bill(db, user, req)
        rem_note = _format_reminder_label(created.reminder_enabled, created.reminder_days_before)
        updated["execution_status"] = "executed"
        updated["execution_mode"] = execution_mode
        updated["created_id"] = str(created.id)
        updated["bill_name"] = created.bill_name
        updated["bill_category"] = created.bill_category
        updated["expected_amount"] = str(amt)
        updated["due_date"] = created.due_date.isoformat()
        updated["reminder_enabled"] = created.reminder_enabled
        updated["reminder_days_before"] = list(created.reminder_days_before or [])
        updated["executed_label"] = (
            f"{created.bill_name} (₹{amt}, due {created.due_date.isoformat()}"
            + (f", {rem_note}" if rem_note else "")
            + ")"
        )
        updated["requires_user_confirmation"] = False
        return updated, True

    if action_type == "update_bill":
        import uuid as _uuid

        from app.schemas.bills import BillUpdateRequest
        from app.services.bills.bill_service import BillService

        raw_target = updated.get("target_id")
        if not raw_target:
            if raise_on_incomplete:
                raise HTTPException(status_code=400, detail="Matching bill ID is required to update.")
            return updated, False

        due_val = dt.date.fromisoformat(str(updated["due_date"])) if updated.get("due_date") else None
        amt_val = (
            Decimal(str(updated["expected_amount"])).quantize(Decimal("0.01"))
            if updated.get("expected_amount") is not None
            else None
        )
        rem_en_val = updated.get("reminder_enabled")
        rem_days_raw = updated.get("reminder_days_before")
        rem_days_val = [int(d) for d in rem_days_raw] if isinstance(rem_days_raw, list) else None

        req = BillUpdateRequest(
            due_date=due_val,
            expected_amount=amt_val,
            current_amount=amt_val,
            description=updated.get("description") or None,
            reminder_enabled=bool(rem_en_val) if rem_en_val is not None else None,
            reminder_days_before=rem_days_val if rem_days_val is not None else None,
        )
        saved_bill = BillService().update_bill(db, user, _uuid.UUID(str(raw_target)), req)
        parts: list[str] = [f"due {saved_bill.due_date.isoformat()}"]
        if saved_bill.expected_amount is not None:
            parts.append(f"₹{saved_bill.expected_amount}")
        rem_note = _format_reminder_label(saved_bill.reminder_enabled, saved_bill.reminder_days_before)
        if rem_note:
            parts.append(rem_note)
        if updated.get("description"):
            parts.append("note saved")
        updated["execution_status"] = "executed"
        updated["execution_mode"] = execution_mode
        updated["created_id"] = str(saved_bill.id)
        updated["bill_name"] = saved_bill.bill_name
        updated["due_date"] = saved_bill.due_date.isoformat()
        updated["executed_label"] = f"{saved_bill.bill_name} ({', '.join(parts)})"
        updated["requires_user_confirmation"] = False
        return updated, True

    if action_type == "create_subscription":
        from app.schemas.subscriptions import SubscriptionCreateRequest
        from app.services.subscriptions.subscription_service import SubscriptionService

        raw_amt = updated.get("amount")
        if raw_amt is None or Decimal(str(raw_amt)) <= Decimal("0"):
            if raise_on_incomplete:
                raise HTTPException(
                    status_code=400, detail="Valid positive subscription amount is required."
                )
            return updated, False

        amt = Decimal(str(raw_amt)).quantize(Decimal("0.01"))
        start_d = dt.date.fromisoformat(str(updated.get("start_date") or dt.date.today().isoformat()))
        next_d = dt.date.fromisoformat(str(updated.get("next_renewal_date") or start_d.isoformat()))
        sub_name = str(updated.get("subscription_name") or "OTT Subscription").strip()
        billing_freq = str(updated.get("billing_frequency") or "monthly")
        rem_en = bool(updated.get("reminder_enabled")) if updated.get("reminder_enabled") is not None else True
        rem_days_raw = updated.get("reminder_days_before")
        rem_days = [int(d) for d in rem_days_raw] if isinstance(rem_days_raw, list) and rem_days_raw else [7, 3, 1, 0]

        req = SubscriptionCreateRequest(
            subscription_name=sub_name,
            provider_name=updated.get("provider_name") or sub_name,
            category=str(updated.get("category") or "ott_streaming"),  # type: ignore[arg-type]
            description=updated.get("description") or f"Created via AI Assistant: {sub_name}",
            notes=updated.get("notes") or None,
            amount=amt,
            currency="INR",
            billing_frequency=billing_freq,  # type: ignore[arg-type]
            start_date=start_d,
            next_renewal_date=next_d,
            reminder_enabled=rem_en,
            reminder_days_before=rem_days,
        )
        created_sub = SubscriptionService().create_subscription(db, user, req)
        rem_note = _format_reminder_label(created_sub.reminder_enabled, created_sub.reminder_days_before)
        updated["execution_status"] = "executed"
        updated["execution_mode"] = execution_mode
        updated["created_id"] = str(created_sub.id)
        updated["subscription_name"] = created_sub.subscription_name
        updated["category"] = created_sub.category
        updated["amount"] = str(amt)
        updated["billing_frequency"] = created_sub.billing_frequency
        updated["next_renewal_date"] = created_sub.next_renewal_date.isoformat()
        updated["executed_label"] = (
            f"{created_sub.subscription_name} (₹{amt}/{created_sub.billing_frequency}, next {created_sub.next_renewal_date.isoformat()}"
            + (f", {rem_note}" if rem_note else "")
            + ")"
        )
        updated["requires_user_confirmation"] = False
        return updated, True

    if action_type == "update_subscription":
        import uuid as _uuid

        from app.schemas.subscriptions import SubscriptionUpdateRequest
        from app.services.subscriptions.subscription_service import SubscriptionService

        raw_target = updated.get("target_id")
        if not raw_target:
            if raise_on_incomplete:
                raise HTTPException(status_code=400, detail="Matching subscription ID is required to update.")
            return updated, False

        next_val = (
            dt.date.fromisoformat(str(updated["next_renewal_date"]))
            if updated.get("next_renewal_date")
            else None
        )
        amt_val = (
            Decimal(str(updated["amount"])).quantize(Decimal("0.01"))
            if updated.get("amount") is not None
            else None
        )
        rem_en_val = updated.get("reminder_enabled")
        rem_days_raw = updated.get("reminder_days_before")
        rem_days_val = [int(d) for d in rem_days_raw] if isinstance(rem_days_raw, list) else None

        req = SubscriptionUpdateRequest(
            next_renewal_date=next_val,
            amount=amt_val,
            notes=updated.get("notes") or None,
            reminder_enabled=bool(rem_en_val) if rem_en_val is not None else None,
            reminder_days_before=rem_days_val if rem_days_val is not None else None,
        )
        saved_sub = SubscriptionService().update_subscription(db, user, _uuid.UUID(str(raw_target)), req)
        parts: list[str] = []
        if saved_sub.next_renewal_date:
            parts.append(f"next {saved_sub.next_renewal_date.isoformat()}")
        if saved_sub.amount is not None:
            parts.append(f"₹{saved_sub.amount}/{saved_sub.billing_frequency}")
        rem_note = _format_reminder_label(saved_sub.reminder_enabled, saved_sub.reminder_days_before)
        if rem_note:
            parts.append(rem_note)
        if updated.get("notes"):
            parts.append("note saved")
        updated["execution_status"] = "executed"
        updated["execution_mode"] = execution_mode
        updated["created_id"] = str(saved_sub.id)
        updated["subscription_name"] = saved_sub.subscription_name
        updated["executed_label"] = f"{saved_sub.subscription_name} ({', '.join(parts)})"
        updated["requires_user_confirmation"] = False
        return updated, True

    if action_type == "update_transaction":
        import uuid as _uuid

        from app.schemas.finance.transaction import TransactionUpdateRequest
        from app.services.finance.transaction_service import TransactionService

        raw_target = updated.get("target_id")
        if not raw_target:
            if raise_on_incomplete:
                raise HTTPException(status_code=400, detail="Matching transaction ID is required to update.")
            return updated, False

        tx_date_val = (
            dt.date.fromisoformat(str(updated["transaction_date"]))
            if updated.get("transaction_date")
            else None
        )
        amt_val = (
            Decimal(str(updated["amount"])).quantize(Decimal("0.01"))
            if updated.get("amount") is not None
            else None
        )
        req = TransactionUpdateRequest(
            amount=amt_val,
            transaction_date=tx_date_val,
            notes=updated.get("notes") or None,
        )
        saved_tx = TransactionService().update_transaction(db, user, _uuid.UUID(str(raw_target)), req)
        parts: list[str] = [f"₹{saved_tx.amount}", saved_tx.transaction_date.isoformat()]
        if updated.get("notes"):
            parts.append("note saved")
        updated["execution_status"] = "executed"
        updated["execution_mode"] = execution_mode
        updated["created_id"] = str(saved_tx.id)
        updated["executed_label"] = f"{saved_tx.description} ({', '.join(parts)})"
        updated["requires_user_confirmation"] = False
        return updated, True

    if action_type == "create_transaction":
        import uuid as _uuid

        from app.schemas.finance.transaction import TransactionCreateRequest
        from app.services.finance.transaction_service import TransactionService

        raw_amt = updated.get("amount")
        raw_acc = updated.get("account_id")
        raw_tx_date = updated.get("transaction_date")
        if raw_amt is None or Decimal(str(raw_amt)) <= Decimal("0") or not raw_acc or not raw_tx_date:
            if raise_on_incomplete:
                raise HTTPException(
                    status_code=400,
                    detail="Account, positive amount, and transaction date are required to record a transaction.",
                )
            return updated, False

        amt = Decimal(str(raw_amt)).quantize(Decimal("0.01"))
        tx_date = dt.date.fromisoformat(str(raw_tx_date))
        cat_raw = updated.get("category_id")
        req = TransactionCreateRequest(
            account_id=_uuid.UUID(str(raw_acc)),
            transaction_type=str(updated.get("transaction_type") or "expense"),  # type: ignore[arg-type]
            amount=amt,
            currency="INR",
            category_id=_uuid.UUID(str(cat_raw)) if cat_raw else None,
            description=str(updated.get("description") or "Assistant transaction")[:250],
            merchant_payee=updated.get("merchant_payee") or None,
            transaction_date=tx_date,
            notes=updated.get("notes") or None,
        )
        created_tx = TransactionService().create_transaction(
            db=db, user=user, req=req, source="manual", commit=True
        )
        updated["execution_status"] = "executed"
        updated["execution_mode"] = execution_mode
        updated["created_id"] = str(created_tx.id)
        updated["amount"] = str(amt)
        updated["account_id"] = str(created_tx.account_id)
        updated["transaction_date"] = created_tx.transaction_date.isoformat()
        updated["missing_fields"] = []
        acc_label = updated.get("account_name") or created_tx.account_name or ""
        updated["executed_label"] = (
            f"{created_tx.description} (₹{amt} on {created_tx.transaction_date.isoformat()}"
            + (f" · {acc_label}" if acc_label else "")
            + ")"
        )
        updated["requires_user_confirmation"] = False
        return updated, True

    if raise_on_incomplete:
        raise HTTPException(status_code=400, detail=f"Unsupported draft action '{action_type}'.")
    return updated, False


_MAX_AUDIO_BYTES = 8 * 1024 * 1024  # 8 MB cap


def _normalize_audio_to_wav(audio_bytes: bytes, suffix: str) -> bytes | None:
    """
    Convert browser MediaRecorder containers (webm/ogg/mp4/opus) to 16 kHz mono PCM WAV via ffmpeg
    so Whisper never fails on partial container headers. Returns None cleanly if ffmpeg is unavailable
    or input bytes are non-audio stubs (e.g. unit test mocks).
    """
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin or not audio_bytes:
        return None
    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tf:
            tf.write(audio_bytes)
            tmp_path = tf.name
        proc = subprocess.run(
            [
                ffmpeg_bin,
                "-y",
                "-v",
                "error",
                "-i",
                tmp_path,
                "-ar",
                "16000",
                "-ac",
                "1",
                "-c:a",
                "pcm_s16le",
                "-f",
                "wav",
                "pipe:1",
            ],
            capture_output=True,
            timeout=12,
            check=False,
        )
        if proc.returncode == 0 and proc.stdout.startswith(b"RIFF") and len(proc.stdout) > 44:
            return proc.stdout
    except Exception:
        return None
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
    return None


_WHISPER_HALLUCINATIONS = {
    "",
    ".",
    "thank you",
    "thank you.",
    "thanks",
    "thanks.",
    "thank you very much.",
    "thanks for watching.",
    "thanks for watching",
    "you",
    "bye",
    "bye.",
}

_PIPER_VOICE_LOCK = None
_PIPER_VOICE_CACHE = None


def _get_piper_voice():
    global _PIPER_VOICE_LOCK, _PIPER_VOICE_CACHE
    if _PIPER_VOICE_CACHE is not None:
        return _PIPER_VOICE_CACHE
    import threading
    from pathlib import Path

    if _PIPER_VOICE_LOCK is None:
        _PIPER_VOICE_LOCK = threading.Lock()
    with _PIPER_VOICE_LOCK:
        if _PIPER_VOICE_CACHE is not None:
            return _PIPER_VOICE_CACHE
        model_path = Path(__file__).resolve().parents[3] / ".cache" / "tts" / "en_US-amy-medium.onnx"
        if not model_path.exists():
            return None
        try:
            from piper import PiperVoice

            _PIPER_VOICE_CACHE = PiperVoice.load(str(model_path))
            return _PIPER_VOICE_CACHE
        except Exception:
            return None


def _clean_pcm_wav_bytes(wav_bytes: bytes) -> tuple[bytes, bool]:
    """
    Validate PCM WAV bytes, remove microphone DC bias, detect silent recordings,
    and normalize quiet spoken speech so Whisper does not hallucinate 'Thank you.'.
    Returns (cleaned_wav_bytes, has_audible_signal).
    """
    import io
    import wave

    import numpy as np

    try:
        with wave.open(io.BytesIO(wav_bytes), "rb") as wf:
            n_channels = wf.getnchannels()
            sampwidth = wf.getsampwidth()
            framerate = wf.getframerate()
            frames = wf.readframes(wf.getnframes())
    except Exception:
        return wav_bytes, True

    if sampwidth != 2 or not frames:
        return wav_bytes, bool(frames)

    arr = np.frombuffer(frames, dtype="<i2").astype(np.float32)
    if n_channels > 1:
        arr = arr.reshape(-1, n_channels).mean(axis=1)
    if arr.size == 0:
        return wav_bytes, False

    samples = arr / 32768.0
    samples = samples - float(np.mean(samples))
    rms = float(np.sqrt(np.mean(samples * samples)))
    peak = float(np.max(np.abs(samples)))
    if rms < 0.00035 or peak < 0.0015:
        return wav_bytes, False

    if peak < 0.65:
        gain = min(14.0, 0.75 / peak)
        samples = samples * gain

    pcm16 = np.clip(samples * 32767.0, -32768.0, 32767.0).astype("<i2").tobytes()
    out = io.BytesIO()
    with wave.open(out, "wb") as wf_out:
        wf_out.setnchannels(1)
        wf_out.setsampwidth(2)
        wf_out.setframerate(framerate or 16000)
        wf_out.writeframes(pcm16)
    return out.getvalue(), True


def transcribe_voice_audio(
    audio_bytes: bytes,
    *,
    filename: str = "recording.webm",
    content_type: str = "audio/webm",
) -> tuple[str, str]:
    """
    Transcribe browser microphone audio using server-side Groq Whisper (`whisper-large-v3-turbo`
    with `whisper-large-v3` fallback). Removes DC offset, normalizes gain, rejects silent clips,
    and filters Whisper silence hallucinations ('Thank you.'). Audio stays transient.
    """
    if not audio_bytes or len(audio_bytes) < 64:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Recorded audio is empty. Please speak clearly and try again.",
        )
    if len(audio_bytes) > _MAX_AUDIO_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="Audio recording exceeds 8 MB limit.",
        )

    provider = GroqAiProvider()
    if not provider.is_available():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Server speech-to-text (Groq Whisper) is disabled or unconfigured.",
        )

    safe_name = re.sub(r"[^a-zA-Z0-9._-]", "_", filename or "recording.webm")[:60]
    if "." not in safe_name:
        safe_name = f"{safe_name}.webm"
    mime = (content_type or "audio/webm").split(";")[0].strip()

    ext = f".{safe_name.rsplit('.', 1)[-1]}"
    is_wav_input = mime == "audio/wav" or audio_bytes[:4] == b"RIFF"
    wav_bytes = audio_bytes if is_wav_input else _normalize_audio_to_wav(audio_bytes, ext)

    if wav_bytes is not None and wav_bytes[:4] == b"RIFF":
        wav_bytes, has_signal = _clean_pcm_wav_bytes(wav_bytes)
        if not has_signal:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="No audible speech detected. Please check your microphone level and try again.",
            )

    upload_tuple = (
        ("recording.wav", wav_bytes, "audio/wav")
        if wav_bytes is not None
        else (safe_name, audio_bytes, mime)
    )

    last_exc: Exception | None = None
    client = provider._get_client()
    for stt_model in ("whisper-large-v3-turbo", "whisper-large-v3"):
        try:
            result = client.audio.transcriptions.create(
                file=upload_tuple,
                model=stt_model,
                language="en",
                response_format="verbose_json",
                prompt="Hello Kiyora. Yesterday I spent 1,759 rupees on groceries from my SBI bank account.",
                temperature=0.0,
            )
            transcript = (getattr(result, "text", None) or "").strip()
            segments = getattr(result, "segments", None) or []
            avg_no_speech = 0.0
            if segments:
                probs = [
                    float(s.get("no_speech_prob", 0.0) if isinstance(s, dict) else getattr(s, "no_speech_prob", 0.0))
                    for s in segments
                ]
                avg_no_speech = sum(probs) / max(1, len(probs))

            if not transcript:
                last_exc = ValueError("Empty transcription")
                continue

            is_likely_hallucination = (
                transcript.lower() in _WHISPER_HALLUCINATIONS and avg_no_speech > 0.45
            ) or avg_no_speech > 0.78
            if is_likely_hallucination:
                last_exc = ValueError("No clear speech recognized")
                if stt_model == "whisper-large-v3-turbo":
                    continue
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="No clear speech recognized. Please speak closer to your microphone and try again.",
                )

            return transcript, f"groq:{stt_model}"
        except HTTPException:
            raise
        except Exception as exc:
            last_exc = exc
            continue

    raise HTTPException(
        status_code=status.HTTP_502_BAD_GATEWAY,
        detail=f"Speech transcription failed: {last_exc}",
    ) from last_exc


def synthesize_voice_speech(raw_text: str) -> bytes:
    """
    Synthesize natural, warm female voice WAV audio using local Piper neural TTS (`en_US-amy-medium`),
    with `gTTS` -> `flite` (`slt`) -> `espeak-ng` graceful fallbacks.
    """
    import io
    import wave

    clean = re.sub(r"₹\s*([0-9,]+)\.00\b", r"\1 rupees", raw_text or "")
    clean = re.sub(r"₹\s*", "rupees ", clean)
    clean = re.sub(r"(?<=\d),(?=\d)", "", clean)
    clean = re.sub(r"\[(\d+)\]", " ", clean)
    clean = re.sub(r"[#*`_>|[\]]+", " ", clean)
    clean = clean.replace("•", ". ").replace("·", ", ").replace("—", ", ")
    clean = re.sub(r"[\x00-\x1f\x7f]+", " ", clean)
    clean = re.sub(r"\s+", " ", clean).strip()
    if not clean:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Speech text cannot be empty.",
        )
    clean = clean[:2000]

    # 1. Local Neural Female Voice via Piper ONNX (`en_US-amy-medium`) — smooth, natural, fast
    piper_voice = _get_piper_voice()
    if piper_voice is not None:
        try:
            from piper.config import SynthesisConfig

            buf = io.BytesIO()
            cfg = SynthesisConfig(length_scale=0.96, noise_scale=0.55, noise_w_scale=0.75)
            with wave.open(buf, "wb") as wf:
                piper_voice.synthesize_wav(clean, wf, syn_config=cfg)
            wav_data = buf.getvalue()
            if wav_data.startswith(b"RIFF") and len(wav_data) > 44:
                return wav_data
        except Exception:
            pass

    # 2. Smooth neural gTTS fallback (converted to RIFF WAV via ffmpeg)
    ffmpeg_bin = shutil.which("ffmpeg")
    if ffmpeg_bin:
        try:
            import gtts

            tts_buf = io.BytesIO()
            gtts.gTTS(clean[:1200], lang="en", tld="co.in").write_to_fp(tts_buf)
            proc = subprocess.run(
                [ffmpeg_bin, "-y", "-v", "error", "-i", "pipe:0", "-ar", "22050", "-ac", "1", "-f", "wav", "pipe:1"],
                input=tts_buf.getvalue(),
                capture_output=True,
                timeout=10,
                check=False,
            )
            if proc.returncode == 0 and proc.stdout.startswith(b"RIFF") and len(proc.stdout) > 44:
                return proc.stdout
        except Exception:
            pass

    # 3. Flite female voice (`slt`) offline fallback
    flite_bin = shutil.which("flite")
    if flite_bin:
        try:
            proc = subprocess.run(
                [flite_bin, "-voice", "slt", "-t", clean[:1400], "-o", "/dev/stdout"],
                capture_output=True,
                timeout=10,
                check=False,
            )
            if proc.returncode == 0 and proc.stdout.startswith(b"RIFF") and len(proc.stdout) > 44:
                return proc.stdout
        except Exception:
            pass

    espeak_bin = shutil.which("espeak-ng") or shutil.which("espeak")
    if not espeak_bin:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Local speech synthesizer is unavailable on the server.",
        )

    for voice_flag in ("en-in+f3", "en+f3", "en-in", "en"):
        try:
            proc = subprocess.run(
                [espeak_bin, "-v", voice_flag, "-s", "158", "-p", "62", "--stdin", "--stdout"],
                input=clean.encode("utf-8"),
                capture_output=True,
                timeout=8,
                check=False,
            )
            if proc.returncode == 0 and proc.stdout.startswith(b"RIFF"):
                return proc.stdout
        except subprocess.TimeoutExpired:
            continue

    raise HTTPException(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        detail="Unable to generate Read Aloud audio.",
    )
