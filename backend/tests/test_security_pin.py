import uuid
from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.rate_limit import rate_limiter
from app.core.security import hash_token
from app.models.auth import UserSession
from app.models.finance import FinancialAccount
from app.models.user import User
from app.services.email_service import email_service


def _register_and_login(
    client: TestClient,
    email: str,
    full_name: str = "Pin Tester",
    password: str = "StrongPass#2026",
) -> str:
    rate_limiter.clear()
    reg = client.post(
        "/api/v1/auth/register",
        json={"full_name": full_name, "email": email, "password": password},
    )
    assert reg.status_code == 201, reg.text
    csrf = client.get("/api/v1/auth/csrf").json()["csrf_token"]
    login = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": password},
        headers={"X-CSRF-Token": csrf},
    )
    assert login.status_code == 200, login.text
    return client.get("/api/v1/auth/csrf").json()["csrf_token"]


def test_pin_setup_leading_zeros_and_hash_protection(
    client: TestClient,
    db_session: Session,
):
    email = f"pin_setup_{uuid.uuid4().hex[:8]}@example.in"
    csrf = _register_and_login(client, email, full_name="Aarav Sharma")

    # Initial status: no PIN yet
    st0 = client.get("/api/v1/auth/pin/status")
    assert st0.status_code == 200
    assert st0.json()["pin_enabled"] is False
    assert st0.json()["is_locked"] is False

    # Setup 6-digit PIN with leading zeros
    res = client.post(
        "/api/v1/auth/pin/setup",
        json={"pin": "004219", "confirm_pin": "004219", "pin_length": 6},
        headers={"X-CSRF-Token": csrf},
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["pin_enabled"] is True
    assert body["pin_length"] == 6
    assert body["is_locked"] is False

    # Verify DB stores peppered Argon2id hash (never plaintext) and never leaks via API
    user = db_session.query(User).filter(User.email == email).one()
    assert user.pin_hash is not None
    assert user.pin_hash.startswith("$argon2id$")
    assert "004219" not in user.pin_hash

    me = client.get("/api/v1/auth/me").json()
    assert "pin_hash" not in me
    assert me["pin_enabled"] is True
    assert me["pin_length"] == 6

    # Duplicate setup rejected
    dup = client.post(
        "/api/v1/auth/pin/setup",
        json={"pin": "112233", "confirm_pin": "112233", "pin_length": 6},
        headers={"X-CSRF-Token": csrf},
    )
    assert dup.status_code == 409

    # Lock manually then unlock with leading-zero PIN
    lock_res = client.post("/api/v1/auth/pin/lock", headers={"X-CSRF-Token": csrf})
    assert lock_res.status_code == 200
    assert lock_res.json()["is_locked"] is True

    verify_ok = client.post(
        "/api/v1/auth/pin/verify",
        json={"pin": "004219"},
        headers={"X-CSRF-Token": csrf},
    )
    assert verify_ok.status_code == 200, verify_ok.text
    assert verify_ok.json()["ok"] is True
    assert verify_ok.json()["unlocked"] is True


def test_four_digit_pin_and_validation_and_csrf_protection(client: TestClient):
    email = f"pin_4d_{uuid.uuid4().hex[:8]}@example.in"
    csrf = _register_and_login(client, email)

    # Reject missing CSRF
    no_csrf = client.post(
        "/api/v1/auth/pin/setup",
        json={"pin": "0789", "confirm_pin": "0789", "pin_length": 4},
    )
    assert no_csrf.status_code == 403

    # Reject non-numeric or mismatched PIN
    bad_alpha = client.post(
        "/api/v1/auth/pin/setup",
        json={"pin": "12ab", "confirm_pin": "12ab", "pin_length": 4},
        headers={"X-CSRF-Token": csrf},
    )
    assert bad_alpha.status_code == 422

    bad_mismatch = client.post(
        "/api/v1/auth/pin/setup",
        json={"pin": "0789", "confirm_pin": "0780", "pin_length": 4},
        headers={"X-CSRF-Token": csrf},
    )
    assert bad_mismatch.status_code == 422

    ok = client.post(
        "/api/v1/auth/pin/setup",
        json={"pin": "0789", "confirm_pin": "0789", "pin_length": 4},
        headers={"X-CSRF-Token": csrf},
    )
    assert ok.status_code == 201
    assert ok.json()["pin_length"] == 4


def test_unauthorized_pin_routes_rejected(client: TestClient):
    assert client.get("/api/v1/auth/pin/status").status_code == 401
    csrf = client.get("/api/v1/auth/csrf").json()["csrf_token"]
    assert (
        client.post(
            "/api/v1/auth/pin/verify",
            json={"pin": "123456"},
            headers={"X-CSRF-Token": csrf},
        ).status_code
        == 401
    )


def test_financial_api_protection_and_inactivity_lock(
    client: TestClient,
    db_session: Session,
):
    email = f"pin_lock_{uuid.uuid4().hex[:8]}@example.in"
    csrf = _register_and_login(client, email)

    # Create a real financial account before setting PIN
    acc_res = client.post(
        "/api/v1/finance/accounts",
        json={
            "name": "HDFC Savings",
            "account_type": "savings",
            "opening_balance": "10000.00",
        },
        headers={"X-CSRF-Token": csrf},
    )
    assert acc_res.status_code == 200, acc_res.text

    # Setup PIN
    setup = client.post(
        "/api/v1/auth/pin/setup",
        json={"pin": "246810", "confirm_pin": "246810", "pin_length": 6},
        headers={"X-CSRF-Token": csrf},
    )
    assert setup.status_code == 201

    # Manual Lock blocks financial APIs with 423 Locked while keeping /auth/me active
    client.post("/api/v1/auth/pin/lock", headers={"X-CSRF-Token": csrf})
    assert client.get("/api/v1/auth/me").status_code == 200
    blocked_acc = client.get("/api/v1/finance/accounts")
    assert blocked_acc.status_code == 423
    assert blocked_acc.headers.get("X-App-Lock") == "PIN_LOCKED"
    assert client.get("/api/v1/finance/dashboard").status_code == 423
    assert client.get("/api/v1/reports/summary").status_code == 423

    # Unlock via PIN verification -> financial APIs accessible again
    unlock = client.post(
        "/api/v1/auth/pin/verify",
        json={"pin": "246810"},
        headers={"X-CSRF-Token": csrf},
    )
    assert unlock.status_code == 200
    assert client.get("/api/v1/finance/accounts").status_code == 200

    # Simulate 5 minutes + 1s of server inactivity in PostgreSQL UserSession
    user = db_session.query(User).filter(User.email == email).one()
    raw_session_cookie = client.cookies.get("pfm_session")
    assert raw_session_cookie
    sess = (
        db_session.query(UserSession)
        .filter(UserSession.user_id == user.id, UserSession.token_hash == hash_token(raw_session_cookie))
        .one()
    )
    sess.last_activity_at = datetime.now(UTC) - timedelta(seconds=301)
    db_session.commit()

    # Passive polling header does NOT extend inactivity & immediately returns 423 Locked
    poll = client.get("/api/v1/notifications", headers={"X-Passive-Poll": "1"})
    assert poll.status_code == 423
    assert client.get("/api/v1/finance/accounts").status_code == 423
    assert client.get("/api/v1/auth/pin/status").json()["is_locked"] is True


def test_wrong_pin_lockout_and_rate_limit(client: TestClient, db_session: Session):
    email = f"pin_brute_{uuid.uuid4().hex[:8]}@example.in"
    csrf = _register_and_login(client, email)

    client.post(
        "/api/v1/auth/pin/setup",
        json={"pin": "135791", "confirm_pin": "135791", "pin_length": 6},
        headers={"X-CSRF-Token": csrf},
    )
    client.post("/api/v1/auth/pin/lock", headers={"X-CSRF-Token": csrf})

    # Attempts 1..4 -> 401 with decreasing attempts_left
    for idx in range(4):
        bad = client.post(
            "/api/v1/auth/pin/verify",
            json={"pin": "000000"},
            headers={"X-CSRF-Token": csrf},
        )
        assert bad.status_code == 401
        assert bad.json()["detail"]["attempts_left"] == 4 - idx

    # 5th failed attempt triggers temporary lockout (429)
    locked_res = client.post(
        "/api/v1/auth/pin/verify",
        json={"pin": "000000"},
        headers={"X-CSRF-Token": csrf},
    )
    assert locked_res.status_code == 429
    assert locked_res.json()["detail"]["locked"] is True
    assert locked_res.headers.get("Retry-After")

    # Even the correct PIN is rejected during active lockout window
    during_lock = client.post(
        "/api/v1/auth/pin/verify",
        json={"pin": "135791"},
        headers={"X-CSRF-Token": csrf},
    )
    assert during_lock.status_code == 429

    # Once lockout expires, valid PIN succeeds and resets counter
    user = db_session.query(User).filter(User.email == email).one()
    user.pin_locked_until = datetime.now(UTC) - timedelta(seconds=1)
    db_session.commit()

    ok = client.post(
        "/api/v1/auth/pin/verify",
        json={"pin": "135791"},
        headers={"X-CSRF-Token": csrf},
    )
    assert ok.status_code == 200
    assert ok.json()["unlocked"] is True
    db_session.refresh(user)
    assert user.pin_failed_attempts == 0


def test_pin_change_disable_recovery_and_sensitive_reauth(
    client: TestClient,
    db_session: Session,
):
    email_service.clear_mailbox()
    email = f"pin_mgmt_{uuid.uuid4().hex[:8]}@example.in"
    csrf = _register_and_login(client, email, password="MyPassword#123")

    acc = client.post(
        "/api/v1/finance/accounts",
        json={"name": "SBI Savings", "account_type": "savings", "opening_balance": "5000.00"},
        headers={"X-CSRF-Token": csrf},
    ).json()

    # Setup 6-digit PIN -> Change to 4-digit PIN
    assert (
        client.post(
            "/api/v1/auth/pin/setup",
            json={"pin": "112233", "confirm_pin": "112233", "pin_length": 6},
            headers={"X-CSRF-Token": csrf},
        ).status_code
        == 201
    )

    chg = client.post(
        "/api/v1/auth/pin/change",
        json={
            "current_pin": "112233",
            "new_pin": "4321",
            "confirm_new_pin": "4321",
            "pin_length": 4,
        },
        headers={"X-CSRF-Token": csrf},
    )
    assert chg.status_code == 200
    assert chg.json()["pin_length"] == 4

    # Enable auto-lock 15 min + sensitive-action PIN protection
    sec = client.patch(
        "/api/v1/auth/pin/settings",
        json={"pin_auto_lock_seconds": 900, "pin_require_for_sensitive_actions": True},
        headers={"X-CSRF-Token": csrf},
    )
    assert sec.status_code == 200
    assert sec.json()["pin_auto_lock_seconds"] == 900
    assert sec.json()["pin_require_for_sensitive_actions"] is True

    # Sensitive actions require X-PIN-Reauth-Token (428 without it)
    edit_blocked = client.patch(
        f"/api/v1/finance/accounts/{acc['id']}",
        json={"name": "SBI Main"},
        headers={"X-CSRF-Token": csrf},
    )
    assert edit_blocked.status_code == 428
    assert client.get("/api/v1/reports/export/csv").status_code == 428

    # Issue single-use sensitive reauth token with current PIN "4321"
    reauth = client.post(
        "/api/v1/auth/pin/reauth",
        json={"pin": "4321"},
        headers={"X-CSRF-Token": csrf},
    )
    assert reauth.status_code == 200
    reauth_token = reauth.json()["reauth_token"]

    edit_ok = client.patch(
        f"/api/v1/finance/accounts/{acc['id']}",
        json={"name": "SBI Main"},
        headers={"X-CSRF-Token": csrf, "X-PIN-Reauth-Token": reauth_token},
    )
    assert edit_ok.status_code == 200
    assert edit_ok.json()["name"] == "SBI Main"

    # Replaying consumed single-use token is rejected with 428
    replay = client.get(
        "/api/v1/reports/export/csv",
        headers={"X-PIN-Reauth-Token": reauth_token},
    )
    assert replay.status_code == 428

    # Forgot PIN / Reset flow: request optional email OTP + verify password -> reset PIN
    otp_req = client.post("/api/v1/auth/pin/forgot/request-otp", headers={"X-CSRF-Token": csrf})
    assert otp_req.status_code == 200
    latest_otp = email_service.get_latest_token_for(email)
    assert latest_otp and len(latest_otp) == 6

    wrong_pw = client.post(
        "/api/v1/auth/pin/forgot/verify-password",
        json={"password": "WrongPassword", "email_otp": latest_otp},
        headers={"X-CSRF-Token": csrf},
    )
    assert wrong_pw.status_code == 401

    ok_pw = client.post(
        "/api/v1/auth/pin/forgot/verify-password",
        json={"password": "MyPassword#123", "email_otp": latest_otp},
        headers={"X-CSRF-Token": csrf},
    )
    assert ok_pw.status_code == 200
    reset_token = ok_pw.json()["reset_token"]
    assert reset_token

    reset_ok = client.post(
        "/api/v1/auth/pin/forgot/reset",
        json={
            "reset_token": reset_token,
            "new_pin": "987654",
            "confirm_new_pin": "987654",
            "pin_length": 6,
        },
        headers={"X-CSRF-Token": csrf},
    )
    assert reset_ok.status_code == 200
    assert reset_ok.json()["pin_enabled"] is True
    assert reset_ok.json()["pin_length"] == 6
    assert reset_ok.json()["is_locked"] is False

    # Disable PIN requires password confirmation
    bad_dis = client.post(
        "/api/v1/auth/pin/disable",
        json={"password": "WrongPassword", "confirm": True},
        headers={"X-CSRF-Token": csrf},
    )
    assert bad_dis.status_code == 401

    dis_ok = client.post(
        "/api/v1/auth/pin/disable",
        json={"password": "MyPassword#123", "confirm": True},
        headers={"X-CSRF-Token": csrf},
    )
    assert dis_ok.status_code == 200
    assert dis_ok.json()["pin_enabled"] is False
    assert dis_ok.json()["is_locked"] is False
    # Financial endpoints work normally again once PIN disabled
    acc_obj = db_session.query(FinancialAccount).filter(FinancialAccount.id == uuid.UUID(acc["id"])).one()
    assert acc_obj.name == "SBI Main"
    assert client.get("/api/v1/finance/accounts").status_code == 200


def test_cross_user_pin_isolation_and_session_expiry(
    client: TestClient,
    db_session: Session,
):
    email_a = f"pin_iso_a_{uuid.uuid4().hex[:8]}@example.in"
    email_b = f"pin_iso_b_{uuid.uuid4().hex[:8]}@example.in"

    csrf_a = _register_and_login(client, email_a, password="PasswordA#123")
    assert (
        client.post(
            "/api/v1/auth/pin/setup",
            json={"pin": "111111", "confirm_pin": "111111", "pin_length": 6},
            headers={"X-CSRF-Token": csrf_a},
        ).status_code
        == 201
    )
    reset_req_a = client.post(
        "/api/v1/auth/pin/forgot/verify-password",
        json={"password": "PasswordA#123"},
        headers={"X-CSRF-Token": csrf_a},
    )
    assert reset_req_a.status_code == 200
    token_a = reset_req_a.json()["reset_token"]
    assert token_a

    # Switch cookie session to User B
    csrf_b = _register_and_login(client, email_b, password="PasswordB#123")
    cross_reset = client.post(
        "/api/v1/auth/pin/forgot/reset",
        json={
            "reset_token": token_a,
            "new_pin": "222222",
            "confirm_new_pin": "222222",
            "pin_length": 6,
        },
        headers={"X-CSRF-Token": csrf_b},
    )
    assert cross_reset.status_code == 400

    # Expire User B's session -> even PIN endpoints reject with 401
    user_b = db_session.query(User).filter(User.email == email_b).one()
    raw_b = client.cookies.get("pfm_session")
    assert raw_b
    sess_b = (
        db_session.query(UserSession)
        .filter(UserSession.user_id == user_b.id, UserSession.token_hash == hash_token(raw_b))
        .one()
    )
    sess_b.expires_at = datetime.now(UTC) - timedelta(seconds=10)
    db_session.commit()

    assert client.get("/api/v1/auth/pin/status").status_code == 401
    assert (
        client.post(
            "/api/v1/auth/pin/setup",
            json={"pin": "333333", "confirm_pin": "333333", "pin_length": 6},
            headers={"X-CSRF-Token": csrf_b},
        ).status_code
        == 401
    )


def test_login_locks_existing_pin_session_and_transfer_requires_pin_reauth(
    client: TestClient,
):
    email = f"pin_transfer_{uuid.uuid4().hex[:8]}@example.in"
    password = "TransferPass#2026"
    csrf = _register_and_login(client, email, password=password)

    acc_a = client.post(
        "/api/v1/finance/accounts",
        json={"name": "HDFC Savings", "account_type": "savings", "opening_balance": "10000.00"},
        headers={"X-CSRF-Token": csrf},
    ).json()
    acc_b = client.post(
        "/api/v1/finance/accounts",
        json={"name": "SBI Wallet", "account_type": "digital_wallet", "opening_balance": "500.00"},
        headers={"X-CSRF-Token": csrf},
    ).json()

    # Configure Security PIN
    assert (
        client.post(
            "/api/v1/auth/pin/setup",
            json={"pin": "019283", "confirm_pin": "019283", "pin_length": 6},
            headers={"X-CSRF-Token": csrf},
        ).status_code
        == 201
    )

    # Logout and log back in -> session must start PIN-locked
    assert client.post("/api/v1/auth/logout", headers={"X-CSRF-Token": csrf}).status_code == 200
    csrf_fresh = client.get("/api/v1/auth/csrf").json()["csrf_token"]
    assert (
        client.post(
            "/api/v1/auth/login",
            json={"email": email, "password": password},
            headers={"X-CSRF-Token": csrf_fresh},
        ).status_code
        == 200
    )
    csrf = client.get("/api/v1/auth/csrf").json()["csrf_token"]
    assert client.get("/api/v1/auth/pin/status").json()["is_locked"] is True
    assert client.get("/api/v1/finance/accounts").status_code == 423

    # Unlock with PIN
    assert (
        client.post(
            "/api/v1/auth/pin/verify",
            json={"pin": "019283"},
            headers={"X-CSRF-Token": csrf},
        ).status_code
        == 200
    )

    # Transfer without X-PIN-Reauth-Token is blocked with 428 even without global sensitive toggle
    no_reauth_tr = client.post(
        "/api/v1/finance/transfers",
        json={
            "source_account_id": acc_a["id"],
            "destination_account_id": acc_b["id"],
            "amount": "1500.00",
            "transfer_date": "2026-12-01",
            "description": "Protected transfer",
        },
        headers={"X-CSRF-Token": csrf},
    )
    assert no_reauth_tr.status_code == 428

    # Obtain single-use transfer reauth token -> transfer succeeds
    reauth1 = client.post(
        "/api/v1/auth/pin/reauth",
        json={"pin": "019283"},
        headers={"X-CSRF-Token": csrf},
    )
    assert reauth1.status_code == 200
    tok1 = reauth1.json()["reauth_token"]

    ok_tr = client.post(
        "/api/v1/finance/transfers",
        json={
            "source_account_id": acc_a["id"],
            "destination_account_id": acc_b["id"],
            "amount": "1500.00",
            "transfer_date": "2026-12-01",
            "description": "Protected transfer",
        },
        headers={"X-CSRF-Token": csrf, "X-PIN-Reauth-Token": tok1},
    )
    assert ok_tr.status_code == 200, ok_tr.text
    tr_id = ok_tr.json()["id"]

    # Reversal also rejects replayed token and requires fresh PIN reauth
    replay_rev = client.post(
        f"/api/v1/finance/transfers/{tr_id}/reverse",
        json={"reason": "Test reversal"},
        headers={"X-CSRF-Token": csrf, "X-PIN-Reauth-Token": tok1},
    )
    assert replay_rev.status_code == 428

    tok2 = client.post(
        "/api/v1/auth/pin/reauth",
        json={"pin": "019283"},
        headers={"X-CSRF-Token": csrf},
    ).json()["reauth_token"]
    ok_rev = client.post(
        f"/api/v1/finance/transfers/{tr_id}/reverse",
        json={"reason": "Test reversal"},
        headers={"X-CSRF-Token": csrf, "X-PIN-Reauth-Token": tok2},
    )
    assert ok_rev.status_code == 200
    assert ok_rev.json()["status"] == "reversed"
