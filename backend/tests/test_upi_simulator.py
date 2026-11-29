import concurrent.futures
import datetime as dt
import uuid
from collections.abc import Generator
from decimal import Decimal
from urllib.parse import parse_qs, urlparse

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select

from app.core.config import settings
from app.core.rate_limit import rate_limiter
from app.db.session import get_db
from app.main import create_application
from app.models.bills import Notification
from app.models.finance import (
    FinancialAccount,
    FinancialCategory,
    FinancialTransaction,
    LedgerEntry,
    LedgerJournal,
)
from app.models.upi_simulator import DemoPayment, DemoPaymentEvent, DemoPaymentSession
from app.models.user import User
from app.repositories.finance.ledger_repository import LedgerRepository
from app.services.upi_simulator.qr_generator import generate_qr_matrix
from tests.conftest import TestingSessionLocal


@pytest.fixture
def live_client() -> Generator[tuple[TestClient, list[str]], None, None]:
    """Real PostgreSQL multi-session TestClient fixture."""
    created_emails: list[str] = []
    app = create_application()

    def real_style_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    app.dependency_overrides[get_db] = real_style_get_db

    with TestClient(app, raise_server_exceptions=False) as tc:
        yield tc, created_emails

    app.dependency_overrides.clear()

    cleanup_db = TestingSessionLocal()
    try:
        for email in created_emails:
            user = cleanup_db.execute(select(User).where(User.email == email)).scalar_one_or_none()
            if user:
                cleanup_db.execute(delete(DemoPaymentEvent).where(DemoPaymentEvent.user_id == user.id))
                cleanup_db.execute(delete(DemoPayment).where(DemoPayment.user_id == user.id))
                cleanup_db.execute(delete(DemoPaymentSession).where(DemoPaymentSession.user_id == user.id))
                cleanup_db.execute(delete(Notification).where(Notification.user_id == user.id))
                acc_ids = list(
                    cleanup_db.execute(
                        select(FinancialAccount.id).where(FinancialAccount.user_id == user.id)
                    ).scalars()
                )
                if acc_ids:
                    cleanup_db.execute(delete(LedgerEntry).where(LedgerEntry.account_id.in_(acc_ids)))
                cleanup_db.execute(delete(LedgerJournal).where(LedgerJournal.user_id == user.id))
                cleanup_db.execute(
                    delete(FinancialTransaction).where(FinancialTransaction.user_id == user.id)
                )
                cleanup_db.execute(
                    delete(FinancialAccount).where(FinancialAccount.user_id == user.id)
                )
                cleanup_db.execute(
                    delete(FinancialCategory).where(FinancialCategory.user_id == user.id)
                )
                cleanup_db.delete(user)
        cleanup_db.commit()
    finally:
        cleanup_db.close()


def _make_client_for_user(email: str, password: str) -> tuple[TestClient, dict[str, str]]:
    app = create_application()

    def real_style_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    app.dependency_overrides[get_db] = real_style_get_db
    tc = TestClient(app, raise_server_exceptions=False)
    login = tc.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert login.status_code == 200, login.text
    csrf = login.cookies.get(settings.CSRF_COOKIE_NAME)
    assert csrf is not None
    return tc, {"X-CSRF-Token": csrf}


def _register_and_login(
    tc: TestClient, created_emails: list[str], prefix: str, name: str
) -> tuple[dict[str, str], str]:
    rate_limiter.clear()
    email = f"{prefix}.{uuid.uuid4().hex[:8]}@example.in"
    created_emails.append(email)
    password = "StrongPassword123!"

    reg = tc.post(
        "/api/v1/auth/register",
        json={"full_name": name, "email": email, "password": password},
    )
    assert reg.status_code == 201, reg.text

    login = tc.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert login.status_code == 200, login.text
    csrf = login.cookies.get(settings.CSRF_COOKIE_NAME)
    assert csrf is not None
    return {"X-CSRF-Token": csrf}, email


def _create_account(
    tc: TestClient,
    headers: dict[str, str],
    name: str,
    opening_balance: str = "10000.00",
    account_type: str = "savings",
) -> dict:
    res = tc.post(
        "/api/v1/finance/accounts",
        json={
            "name": name,
            "account_type": account_type,
            "institution_name": "HDFC Bank" if "HDFC" in name else "SBI",
            "opening_balance": opening_balance,
            "currency": "INR",
        },
        headers=headers,
    )
    assert res.status_code == 200, res.text
    return res.json()


def _mobile_csrf(mobile_tc: TestClient, session_token: str) -> dict[str, str]:
    r = mobile_tc.get("/api/v1/auth/csrf")
    assert r.status_code == 200
    csrf = r.json()["csrf_token"]
    return {"X-CSRF-Token": csrf, "X-UPI-Session-Token": session_token}


class TestMobileUpiPaymentSimulator:
    def test_qr_svg_is_scannable_and_decodes_exact_mobile_url(self) -> None:
        sample_url = "https://example.local:5173/upi-simulator?session=123e4567-e89b-12d3-a456-426614174000&token=secureToken_999"
        matrix = np.array(generate_qr_matrix(sample_url), dtype=np.uint8)
        padded = np.pad((1 - matrix) * 255, 4, constant_values=255)
        img = np.repeat(np.repeat(padded, 8, axis=0), 8, axis=1)
        decoded, _, _ = cv2.QRCodeDetector().detectAndDecode(img)
        assert decoded == sample_url

    def test_successful_outgoing_and_incoming_demo_payments_and_ledger_sync(
        self, live_client: tuple[TestClient, list[str]]
    ) -> None:
        desktop_tc, created = live_client
        headers, _ = _register_and_login(desktop_tc, created, "upi_ok", "UPI User")
        hdfc = _create_account(desktop_tc, headers, "HDFC Savings", "50000.00")

        # 1. Desktop creates QR session
        sess_res = desktop_tc.post(
            "/api/v1/upi-simulator/sessions",
            json={"selected_account_id": hdfc["id"], "ttl_seconds": 600, "single_use": False},
            headers=headers,
        )
        assert sess_res.status_code == 200, sess_res.text
        sess_data = sess_res.json()
        assert sess_data["status"] == "active"
        assert sess_data["session_token"]
        assert "<svg" in sess_data["qr_svg"]
        parsed_url = urlparse(sess_data["mobile_access_url"])
        qs = parse_qs(parsed_url.query)
        assert qs["session"][0] == sess_data["id"]
        assert qs["token"][0] == sess_data["session_token"]

        # 2. Separate unauthenticated mobile client authenticates strictly via X-UPI-Session-Token + CSRF
        with TestClient(desktop_tc.app, raise_server_exceptions=False) as mobile_tc:
            mob_headers = _mobile_csrf(mobile_tc, sess_data["session_token"])
            ctx_res = mobile_tc.get(
                f"/api/v1/upi-simulator/context?session_id={sess_data['id']}&mark_connected=true",
                headers={"X-UPI-Session-Token": sess_data["session_token"]},
            )
            assert ctx_res.status_code == 200, ctx_res.text
            ctx = ctx_res.json()
            assert ctx["demo_disclaimer"] == "DEMO PAYMENT — No real money is transferred."
            assert ctx["session"]["status"] == "connected"
            assert any(a["id"] == hdfc["id"] for a in ctx["accounts"])

            # 3. Outgoing demo payment (CREATED -> PENDING -> SUCCESSFUL)
            init_out = mobile_tc.post(
                "/api/v1/upi-simulator/payments",
                json={
                    "session_id": sess_data["id"],
                    "account_id": hdfc["id"],
                    "direction": "outgoing",
                    "amount": "1250.50",
                    "currency": "INR",
                    "merchant_payee": "Metro Mart Demo",
                    "simulated_upi_id": "metromart@okhdfc",
                    "description": "Groceries via Mobile UPI",
                    "idempotency_key": f"out-{uuid.uuid4().hex}",
                },
                headers=mob_headers,
            )
            assert init_out.status_code == 200, init_out.text
            p_out = init_out.json()
            assert p_out["status"] == "CREATED"
            assert p_out["transaction_id"] is None

            pend_out = mobile_tc.post(
                f"/api/v1/upi-simulator/payments/{p_out['id']}/pending",
                headers=mob_headers,
            )
            assert pend_out.status_code == 200
            assert pend_out.json()["status"] == "PENDING"

            proc_out = mobile_tc.post(
                f"/api/v1/upi-simulator/payments/{p_out['id']}/process",
                json={"outcome": "SUCCESSFUL", "simulated_pin_confirmed": True},
                headers=mob_headers,
            )
            assert proc_out.status_code == 200, proc_out.text
            done_out = proc_out.json()
            assert done_out["status"] == "SUCCESSFUL"
            assert done_out["transaction_id"] is not None
            assert [e["to_status"] for e in done_out["events"]] == ["CREATED", "PENDING", "SUCCESSFUL"]

            # 4. Incoming demo payment (income)
            init_in = mobile_tc.post(
                "/api/v1/upi-simulator/payments",
                json={
                    "session_id": sess_data["id"],
                    "account_id": hdfc["id"],
                    "direction": "incoming",
                    "amount": "500.00",
                    "currency": "INR",
                    "merchant_payee": "Freelance Client",
                    "simulated_upi_id": "client@oksbi",
                    "idempotency_key": f"in-{uuid.uuid4().hex}",
                },
                headers=mob_headers,
            )
            assert init_in.status_code == 200, init_in.text
            p_in = init_in.json()
            proc_in = mobile_tc.post(
                f"/api/v1/upi-simulator/payments/{p_in['id']}/process",
                json={"outcome": "SUCCESSFUL", "simulated_pin_confirmed": True},
                headers=mob_headers,
            )
            assert proc_in.status_code == 200
            assert proc_in.json()["status"] == "SUCCESSFUL"

        # 5. Verify ledger balance reconstruction & debits == credits in PostgreSQL
        db = TestingSessionLocal()
        try:
            acc_row = db.execute(
                select(FinancialAccount).where(FinancialAccount.id == uuid.UUID(hdfc["id"]))
            ).scalar_one()
            expected_bal = Decimal("50000.00") - Decimal("1250.50") + Decimal("500.00")
            assert Decimal(acc_row.current_balance) == expected_bal

            reconstructed = LedgerRepository().calculate_account_balance(
                db, acc_row.id, acc_row.account_type
            )
            assert Decimal(reconstructed) == expected_bal

            journals = list(
                db.execute(
                    select(LedgerJournal).where(LedgerJournal.user_id == acc_row.user_id)
                ).scalars()
            )
            assert len(journals) >= 3  # opening_balance + expense + income
            for j in journals:
                entries = list(
                    db.execute(select(LedgerEntry).where(LedgerEntry.journal_id == j.id)).scalars()
                )
                debits = sum((e.amount for e in entries if e.entry_type == "debit"), Decimal("0.00"))
                credits = sum((e.amount for e in entries if e.entry_type == "credit"), Decimal("0.00"))
                assert debits == credits
        finally:
            db.close()

        # 6. Verify Dashboard & Transactions API synchronization
        tx_list = desktop_tc.get("/api/v1/finance/transactions?source=mobile_upi_simulator").json()
        assert tx_list["total"] == 2
        assert {item["transaction_type"] for item in tx_list["items"]} == {"expense", "income"}
        assert all(item["source"] == "mobile_upi_simulator" for item in tx_list["items"])

        dash = desktop_tc.get("/api/v1/analytics/dashboard?period=this_month").json()
        assert Decimal(dash["total_expenses"]) == Decimal("1250.50")
        assert Decimal(dash["total_income"]) == Decimal("500.00")
        assert Decimal(dash["net_financial_position"]) == Decimal("49249.50")

    def test_failed_and_cancelled_payments_create_no_ledger_entry_and_block_invalid_transitions(
        self, live_client: tuple[TestClient, list[str]]
    ) -> None:
        tc, created = live_client
        headers, _ = _register_and_login(tc, created, "upi_fail", "UPI Fail")
        sbi = _create_account(tc, headers, "SBI Savings", "8000.00")

        # Cancelled payment (CREATED -> CANCELLED)
        c_res = tc.post(
            "/api/v1/upi-simulator/payments",
            json={
                "account_id": sbi["id"],
                "direction": "outgoing",
                "amount": "900.00",
                "currency": "INR",
                "merchant_payee": "Swiggy Demo",
                "simulated_upi_id": "swiggy@oksbi",
                "idempotency_key": f"cancel-{uuid.uuid4().hex}",
            },
            headers=headers,
        )
        assert c_res.status_code == 200
        p_cancel = c_res.json()

        cancel_resp = tc.post(
            f"/api/v1/upi-simulator/payments/{p_cancel['id']}/cancel",
            json={"reason": "Changed mind"},
            headers=headers,
        )
        assert cancel_resp.status_code == 200
        assert cancel_resp.json()["status"] == "CANCELLED"
        assert cancel_resp.json()["transaction_id"] is None

        # Invalid transition: CANCELLED -> PENDING or SUCCESSFUL must fail with 409
        assert tc.post(
            f"/api/v1/upi-simulator/payments/{p_cancel['id']}/pending", headers=headers
        ).status_code == 409
        assert tc.post(
            f"/api/v1/upi-simulator/payments/{p_cancel['id']}/process",
            json={"outcome": "SUCCESSFUL", "simulated_pin_confirmed": True},
            headers=headers,
        ).status_code == 409

        # Failed payment (CREATED -> PENDING -> FAILED)
        f_res = tc.post(
            "/api/v1/upi-simulator/payments",
            json={
                "account_id": sbi["id"],
                "direction": "outgoing",
                "amount": "1200.00",
                "currency": "INR",
                "merchant_payee": "Zomato Demo",
                "simulated_upi_id": "zomato@okaxis",
                "idempotency_key": f"fail-{uuid.uuid4().hex}",
            },
            headers=headers,
        )
        p_fail = f_res.json()
        fail_proc = tc.post(
            f"/api/v1/upi-simulator/payments/{p_fail['id']}/process",
            json={
                "outcome": "FAILED",
                "simulated_pin_confirmed": True,
                "failure_reason": "Simulated bank timeout",
            },
            headers=headers,
        )
        assert fail_proc.status_code == 200
        assert fail_proc.json()["status"] == "FAILED"
        assert fail_proc.json()["transaction_id"] is None

        # Invalid transition: FAILED -> SUCCESSFUL or CANCELLED must fail with 409
        assert tc.post(
            f"/api/v1/upi-simulator/payments/{p_fail['id']}/process",
            json={"outcome": "SUCCESSFUL", "simulated_pin_confirmed": True},
            headers=headers,
        ).status_code == 409
        assert tc.post(
            f"/api/v1/upi-simulator/payments/{p_fail['id']}/cancel",
            headers=headers,
        ).status_code == 409

        # Balance unchanged and zero mobile_upi_simulator ledger transactions created
        acc_after = tc.get(f"/api/v1/finance/accounts/{sbi['id']}").json()
        assert Decimal(acc_after["current_balance"]) == Decimal("8000.00")
        txs = tc.get("/api/v1/finance/transactions?source=mobile_upi_simulator").json()
        assert txs["total"] == 0

    def test_duplicate_submission_and_duplicate_callback_idempotency(
        self, live_client: tuple[TestClient, list[str]]
    ) -> None:
        tc, created = live_client
        headers, _ = _register_and_login(tc, created, "upi_idem", "UPI Idem")
        icici = _create_account(tc, headers, "ICICI Savings", "10000.00")
        idem = f"dup-{uuid.uuid4().hex}"

        payload = {
            "account_id": icici["id"],
            "direction": "outgoing",
            "amount": "450.00",
            "currency": "INR",
            "merchant_payee": "Cafe Demo",
            "simulated_upi_id": "cafe@okicici",
            "idempotency_key": idem,
        }
        r1 = tc.post("/api/v1/upi-simulator/payments", json=payload, headers=headers)
        r2 = tc.post("/api/v1/upi-simulator/payments", json=payload, headers=headers)
        assert r1.status_code == 200 and r2.status_code == 200
        assert r1.json()["id"] == r2.json()["id"]
        assert r2.json()["idempotent_replay"] is True

        # Duplicate process callback with SUCCESSFUL must not post twice
        pid = r1.json()["id"]
        p1 = tc.post(
            f"/api/v1/upi-simulator/payments/{pid}/process",
            json={"outcome": "SUCCESSFUL", "simulated_pin_confirmed": True},
            headers=headers,
        )
        p2 = tc.post(
            f"/api/v1/upi-simulator/payments/{pid}/process",
            json={"outcome": "SUCCESSFUL", "simulated_pin_confirmed": True},
            headers=headers,
        )
        assert p1.status_code == 200 and p2.status_code == 200
        assert p1.json()["transaction_id"] == p2.json()["transaction_id"]
        assert p2.json()["idempotent_replay"] is True

        # Conflicting callback after SUCCESSFUL must be rejected (409)
        conflict = tc.post(
            f"/api/v1/upi-simulator/payments/{pid}/process",
            json={"outcome": "FAILED", "simulated_pin_confirmed": True},
            headers=headers,
        )
        assert conflict.status_code == 409

        # Exactly 1 transaction deducted once
        acc_after = tc.get(f"/api/v1/finance/accounts/{icici['id']}").json()
        assert Decimal(acc_after["current_balance"]) == Decimal("9550.00")
        assert tc.get("/api/v1/finance/transactions?source=mobile_upi_simulator").json()["total"] == 1

    def test_security_cross_user_isolation_invalid_inputs_expired_session_and_no_pin_storage(
        self, live_client: tuple[TestClient, list[str]]
    ) -> None:
        tc_a, created = live_client
        headers_a, _ = _register_and_login(tc_a, created, "upi_user_a", "User A")
        acc_a = _create_account(tc_a, headers_a, "HDFC A", "15000.00")
        sess_a = tc_a.post(
            "/api/v1/upi-simulator/sessions",
            json={"selected_account_id": acc_a["id"], "ttl_seconds": 600},
            headers=headers_a,
        ).json()

        # Public unauthenticated access is strictly forbidden
        with TestClient(tc_a.app, raise_server_exceptions=False) as anon_tc:
            assert anon_tc.get("/api/v1/upi-simulator/accounts").status_code == 401
            assert anon_tc.get("/api/v1/upi-simulator/payments").status_code == 401

        # Separate User B cannot access User A's account or session
        with TestClient(tc_a.app, raise_server_exceptions=False) as tc_b:
            headers_b, _ = _register_and_login(tc_b, created, "upi_user_b", "User B")

            assert tc_b.get(f"/api/v1/upi-simulator/sessions/{sess_a['id']}").status_code == 404
            cross_pay = tc_b.post(
                "/api/v1/upi-simulator/payments",
                json={
                    "account_id": acc_a["id"],
                    "direction": "outgoing",
                    "amount": "100.00",
                    "currency": "INR",
                    "merchant_payee": "Cross User",
                    "simulated_upi_id": "cross@okaxis",
                    "idempotency_key": f"cross-{uuid.uuid4().hex}",
                },
                headers=headers_b,
            )
            assert cross_pay.status_code == 404

            # Invalid account ID
            bad_acc = tc_b.post(
                "/api/v1/upi-simulator/payments",
                json={
                    "account_id": str(uuid.uuid4()),
                    "direction": "outgoing",
                    "amount": "100.00",
                    "currency": "INR",
                    "merchant_payee": "Missing Acc",
                    "simulated_upi_id": "missing@okaxis",
                    "idempotency_key": f"badacc-{uuid.uuid4().hex}",
                },
                headers=headers_b,
            )
            assert bad_acc.status_code == 404

            # Invalid amount and currency + extra raw PIN rejection
            acc_b = _create_account(tc_b, headers_b, "SBI B", "5000.00")
            assert (
                tc_b.post(
                    "/api/v1/upi-simulator/payments",
                    json={
                        "account_id": acc_b["id"],
                        "direction": "outgoing",
                        "amount": "0.00",
                        "currency": "INR",
                        "merchant_payee": "Zero",
                        "simulated_upi_id": "zero@okaxis",
                        "idempotency_key": "z1",
                    },
                    headers=headers_b,
                ).status_code
                == 422
            )
            assert (
                tc_b.post(
                    "/api/v1/upi-simulator/payments",
                    json={
                        "account_id": acc_b["id"],
                        "direction": "outgoing",
                        "amount": "100.00",
                        "currency": "USD",
                        "merchant_payee": "Foreign",
                        "simulated_upi_id": "usd@okaxis",
                        "idempotency_key": "u1",
                    },
                    headers=headers_b,
                ).status_code
                == 422
            )
            # Attempting to send raw UPI PIN string is explicitly rejected
            valid_p = tc_b.post(
                "/api/v1/upi-simulator/payments",
                json={
                    "account_id": acc_b["id"],
                    "direction": "outgoing",
                    "amount": "100.00",
                    "currency": "INR",
                    "merchant_payee": "Pin Check",
                    "simulated_upi_id": "pin@okaxis",
                    "idempotency_key": f"pin-{uuid.uuid4().hex}",
                },
                headers=headers_b,
            ).json()
            assert (
                tc_b.post(
                    f"/api/v1/upi-simulator/payments/{valid_p['id']}/process",
                    json={"outcome": "SUCCESSFUL", "simulated_pin_confirmed": True, "upi_pin": "1234"},
                    headers=headers_b,
                ).status_code
                == 422
            )

        # Expired session token must be rejected
        db = TestingSessionLocal()
        try:
            db_sess = db.execute(
                select(DemoPaymentSession).where(DemoPaymentSession.id == uuid.UUID(sess_a["id"]))
            ).scalar_one()
            db_sess.expires_at = dt.datetime.now(dt.UTC) - dt.timedelta(minutes=1)
            db.commit()
        finally:
            db.close()

        with TestClient(tc_a.app, raise_server_exceptions=False) as exp_tc:
            exp_ctx = exp_tc.get(
                f"/api/v1/upi-simulator/context?session_id={sess_a['id']}",
                headers={"X-UPI-Session-Token": sess_a["session_token"]},
            )
            assert exp_ctx.status_code == 401

    def test_concurrent_payment_requests_serialize_safely_against_insufficient_balance(
        self, live_client: tuple[TestClient, list[str]]
    ) -> None:
        tc, created = live_client
        headers, email = _register_and_login(tc, created, "upi_conc", "Concurrent User")
        acc = _create_account(tc, headers, "HDFC Tight", "1000.00")

        p1 = tc.post(
            "/api/v1/upi-simulator/payments",
            json={
                "account_id": acc["id"],
                "direction": "outgoing",
                "amount": "800.00",
                "currency": "INR",
                "merchant_payee": "Concurrent A",
                "simulated_upi_id": "ca@okhdfc",
                "idempotency_key": f"c1-{uuid.uuid4().hex}",
            },
            headers=headers,
        ).json()
        p2 = tc.post(
            "/api/v1/upi-simulator/payments",
            json={
                "account_id": acc["id"],
                "direction": "outgoing",
                "amount": "800.00",
                "currency": "INR",
                "merchant_payee": "Concurrent B",
                "simulated_upi_id": "cb@okhdfc",
                "idempotency_key": f"c2-{uuid.uuid4().hex}",
            },
            headers=headers,
        ).json()

        def run_process(payment_id: str) -> dict:
            worker_tc, worker_headers = _make_client_for_user(email, "StrongPassword123!")
            try:
                res = worker_tc.post(
                    f"/api/v1/upi-simulator/payments/{payment_id}/process",
                    json={"outcome": "SUCCESSFUL", "simulated_pin_confirmed": True},
                    headers=worker_headers,
                )
                assert res.status_code == 200, res.text
                return res.json()
            finally:
                worker_tc.close()

        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            f1 = pool.submit(run_process, p1["id"])
            f2 = pool.submit(run_process, p2["id"])
            results = [f1.result(), f2.result()]

        statuses = sorted(r["status"] for r in results)
        assert statuses == ["FAILED", "SUCCESSFUL"]

        acc_after = tc.get(f"/api/v1/finance/accounts/{acc['id']}").json()
        assert Decimal(acc_after["current_balance"]) == Decimal("200.00")
        assert tc.get("/api/v1/finance/transactions?source=mobile_upi_simulator").json()["total"] == 1
