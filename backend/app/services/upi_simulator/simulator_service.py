import datetime as dt
import ipaddress
import secrets
import socket
import uuid
from decimal import Decimal
from urllib.parse import urlparse

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.rate_limit import rate_limiter
from app.core.security import generate_secure_token, hash_token
from app.models.bills import Notification
from app.models.finance import FinancialAccount
from app.models.upi_simulator import DemoPayment, DemoPaymentEvent, DemoPaymentSession
from app.models.user import User
from app.repositories.bills.bill_repository import BillRepository
from app.repositories.finance.account_repository import AccountRepository
from app.repositories.finance.category_repository import CategoryRepository
from app.repositories.upi_simulator.upi_repository import UpiSimulatorRepository
from app.schemas.finance.transaction import TransactionCreateRequest
from app.schemas.upi_simulator import (
    DemoPaymentCancelRequest,
    DemoPaymentEventResponse,
    DemoPaymentInitiateRequest,
    DemoPaymentListResponse,
    DemoPaymentProcessRequest,
    DemoPaymentResponse,
    DemoPaymentSessionCreateRequest,
    DemoPaymentSessionResponse,
    EligibleAccountResponse,
    EligibleCategoryResponse,
    SimulatorContextResponse,
)
from app.services.analytics.period_utils import ist_today
from app.services.finance.transaction_service import TransactionService
from app.services.upi_simulator.qr_generator import generate_qr_svg

ALLOWED_PAYMENT_TRANSITIONS: dict[str, set[str]] = {
    "CREATED": {"PENDING", "CANCELLED"},
    "PENDING": {"SUCCESSFUL", "FAILED"},
    "SUCCESSFUL": set(),
    "FAILED": set(),
    "CANCELLED": set(),
}

_LOOPBACK_HOSTS = {"localhost", "127.0.0.1", "::1", "0.0.0.0"}


def _is_loopback_host(hostname: str | None) -> bool:
    if not hostname:
        return True
    norm = hostname.strip().lower()
    if norm in _LOOPBACK_HOSTS:
        return True
    try:
        return ipaddress.ip_address(norm).is_loopback
    except ValueError:
        return False


def _detect_lan_ipv4() -> str | None:
    """Discovers the active LAN IPv4 address via OS routing lookup without sending traffic."""
    for target in (("10.255.255.255", 1), ("192.168.255.255", 1), ("8.8.8.8", 80)):
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            sock.settimeout(0.2)
            sock.connect(target)
            ip = sock.getsockname()[0]
            if ip and not _is_loopback_host(ip):
                return ip
        except OSError:
            continue
        finally:
            sock.close()
    return None


def resolve_network_frontend_origin(
    requested_origin: str | None = None,
) -> tuple[str, bool]:
    """
    Resolves the network-accessible frontend origin for mobile QR URLs.
    Priority:
      1. Valid non-loopback requested_origin (from desktop browser Origin/window.location.origin)
      2. Configured settings.FRONTEND_URL if non-loopback
      3. Dynamically detected LAN IPv4 combined with configured/requested frontend port
      4. Loopback fallback (settings.FRONTEND_URL) with is_loopback_fallback=True
    """
    configured = (settings.FRONTEND_URL or "http://localhost:5173").strip().rstrip("/")
    parsed_cfg = urlparse(configured)
    cfg_scheme = parsed_cfg.scheme or "http"
    cfg_port = parsed_cfg.port

    for candidate in (requested_origin, configured):
        if not candidate:
            continue
        parsed = urlparse(candidate.strip())
        if parsed.scheme in {"http", "https"} and parsed.netloc and not _is_loopback_host(parsed.hostname):
            return f"{parsed.scheme}://{parsed.netloc}".rstrip("/"), False

    lan_ip = _detect_lan_ipv4()
    if lan_ip:
        ref = urlparse(requested_origin.strip()) if requested_origin else parsed_cfg
        scheme = ref.scheme if ref.scheme in {"http", "https"} else cfg_scheme
        port = ref.port if ref.port is not None else cfg_port
        netloc = f"{lan_ip}:{port}" if port else lan_ip
        return f"{scheme}://{netloc}", False

    fallback_ref = requested_origin.strip().rstrip("/") if requested_origin else configured
    return fallback_ref, True


class UpiSimulatorService:
    """
    Modular Mobile UPI Payment Simulator service.
    Manages short-lived QR sessions, explicit payment state transitions,
    idempotent processing, audit events, and atomic double-entry ledger posting
    via TransactionService + LedgerService.
    """

    def __init__(self):
        self.repo = UpiSimulatorRepository()
        self.account_repo = AccountRepository()
        self.category_repo = CategoryRepository()
        self.transaction_service = TransactionService()

    def _check_rate_limit(self, bucket: str, user_id: uuid.UUID, max_requests: int = 30) -> None:
        key = f"upi_sim:{bucket}:{user_id}"
        if not rate_limiter.is_allowed(key, max_requests=max_requests, window_seconds=60):
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many simulator requests. Please wait a moment and try again.",
            )

    def _to_payment_response(
        self, payment: DemoPayment, *, idempotent_replay: bool = False
    ) -> DemoPaymentResponse:
        return DemoPaymentResponse(
            id=payment.id,
            user_id=payment.user_id,
            session_id=payment.session_id,
            account_id=payment.account_id,
            account_name=payment.account.name if payment.account else None,
            institution_name=payment.account.institution_name if payment.account else None,
            transaction_id=payment.transaction_id,
            category_id=payment.category_id,
            category_name=payment.category.name if payment.category else None,
            direction=payment.direction,
            amount=payment.amount,
            currency=payment.currency,
            merchant_payee=payment.merchant_payee,
            simulated_upi_id=payment.simulated_upi_id,
            description=payment.description,
            status=payment.status,
            payment_reference=payment.payment_reference,
            idempotency_key=payment.idempotency_key,
            failure_reason=payment.failure_reason,
            pin_verified_simulated=payment.pin_verified_simulated,
            idempotent_replay=idempotent_replay,
            initiated_at=payment.initiated_at,
            completed_at=payment.completed_at,
            created_at=payment.created_at,
            updated_at=payment.updated_at,
            events=[DemoPaymentEventResponse.model_validate(e) for e in (payment.events or [])],
        )

    def _sync_session_expiry(self, db: Session, session: DemoPaymentSession) -> DemoPaymentSession:
        now = dt.datetime.now(dt.UTC)
        exp = session.expires_at
        if exp.tzinfo is None:
            exp = exp.replace(tzinfo=dt.UTC)
        if session.status in {"active", "connected"} and exp <= now:
            session.status = "expired"
            db.flush()
            db.commit()
        return session

    def _build_session_response(
        self,
        session: DemoPaymentSession,
        *,
        requested_origin: str | None = None,
        raw_token: str | None = None,
    ) -> DemoPaymentSessionResponse:
        origin, is_loopback = resolve_network_frontend_origin(requested_origin)
        if raw_token:
            mobile_url = f"{origin}/upi-simulator?session={session.id}&token={raw_token}"
        else:
            mobile_url = f"{origin}/upi-simulator?session={session.id}"

        qr_svg = generate_qr_svg(mobile_url)
        payments = [self._to_payment_response(p) for p in (session.payments or [])]
        latest = payments[0] if payments else None

        return DemoPaymentSessionResponse(
            id=session.id,
            user_id=session.user_id,
            status=session.status,
            single_use=session.single_use,
            selected_account_id=session.selected_account_id,
            mobile_access_url=mobile_url,
            qr_svg=qr_svg,
            network_origin=origin,
            is_loopback_fallback=is_loopback,
            expires_at=session.expires_at,
            mobile_connected_at=session.mobile_connected_at,
            completed_at=session.completed_at,
            revoked_at=session.revoked_at,
            created_at=session.created_at,
            session_token=raw_token,
            latest_payment=latest,
            payments=payments,
        )

    def _assert_transition(self, current_status: str, target_status: str) -> None:
        allowed = ALLOWED_PAYMENT_TRANSITIONS.get(current_status, set())
        if target_status not in allowed:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Invalid payment state transition: {current_status} -> {target_status}.",
            )

    def _assert_active_account(
        self, db: Session, user_id: uuid.UUID, account_id: uuid.UUID, *, lock: bool = False
    ) -> FinancialAccount:
        stmt = select(FinancialAccount).where(
            FinancialAccount.id == account_id,
            FinancialAccount.user_id == user_id,
        )
        if lock:
            stmt = stmt.with_for_update()
        account = db.execute(stmt).scalar_one_or_none()
        if not account:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Financial account not found.",
            )
        if account.status != "active":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Selected account is not active.",
            )
        if account.currency.upper() != "INR":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Only INR accounts are eligible for the mobile UPI demo simulator.",
            )
        return account

    def create_session(
        self,
        db: Session,
        user: User,
        req: DemoPaymentSessionCreateRequest,
        *,
        requested_origin: str | None = None,
    ) -> DemoPaymentSessionResponse:
        self._check_rate_limit("create_session", user.id, max_requests=30)
        if req.selected_account_id is not None:
            self._assert_active_account(db, user.id, req.selected_account_id)

        raw_token = generate_secure_token()
        now = dt.datetime.now(dt.UTC)
        session = DemoPaymentSession(
            user_id=user.id,
            token_hash=hash_token(raw_token),
            selected_account_id=req.selected_account_id,
            status="active",
            single_use=req.single_use,
            expires_at=now + dt.timedelta(seconds=req.ttl_seconds),
        )
        self.repo.create_session(db, session)
        db.commit()
        session = self.repo.get_session_by_id(db, session.id, user.id) or session
        return self._build_session_response(
            session,
            requested_origin=req.frontend_origin or requested_origin,
            raw_token=raw_token,
        )

    def get_session(
        self,
        db: Session,
        user: User,
        session_id: uuid.UUID,
        *,
        mark_connected: bool = False,
        mobile_user_agent: str | None = None,
        requested_origin: str | None = None,
    ) -> DemoPaymentSessionResponse:
        session = self.repo.get_session_by_id(db, session_id, user.id)
        if not session:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Payment session not found.",
            )
        session = self._sync_session_expiry(db, session)
        if mark_connected and session.status == "active":
            session.status = "connected"
            session.mobile_connected_at = dt.datetime.now(dt.UTC)
            if mobile_user_agent:
                session.mobile_user_agent = mobile_user_agent[:255]
            db.commit()
            session = self.repo.get_session_by_id(db, session.id, user.id) or session
        return self._build_session_response(session, requested_origin=requested_origin)

    def list_sessions(
        self,
        db: Session,
        user: User,
        *,
        requested_origin: str | None = None,
    ) -> list[DemoPaymentSessionResponse]:
        sessions = self.repo.list_sessions(db, user.id, limit=10)
        return [
            self._build_session_response(
                self._sync_session_expiry(db, s), requested_origin=requested_origin
            )
            for s in sessions
        ]

    def revoke_session(
        self,
        db: Session,
        user: User,
        session_id: uuid.UUID,
        *,
        requested_origin: str | None = None,
    ) -> DemoPaymentSessionResponse:
        session = self.repo.get_session_by_id(db, session_id, user.id, for_update=True)
        if not session:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Payment session not found.",
            )
        if session.status in {"active", "connected"}:
            session.status = "revoked"
            session.revoked_at = dt.datetime.now(dt.UTC)
            db.commit()
            session = self.repo.get_session_by_id(db, session.id, user.id) or session
        return self._build_session_response(session, requested_origin=requested_origin)

    def list_eligible_accounts(
        self, db: Session, user: User
    ) -> list[EligibleAccountResponse]:
        accounts = self.account_repo.list_by_user(db, user.id, include_archived=False)
        eligible = [
            acc for acc in accounts if acc.status == "active" and acc.currency.upper() == "INR"
        ]
        return [EligibleAccountResponse.model_validate(a) for a in eligible]

    def get_context(
        self,
        db: Session,
        user: User,
        *,
        session: DemoPaymentSession | None = None,
        requested_origin: str | None = None,
        mark_connected: bool = False,
        mobile_user_agent: str | None = None,
    ) -> SimulatorContextResponse:
        session_resp = None
        if session is not None:
            session_resp = self.get_session(
                db,
                user,
                session.id,
                mark_connected=mark_connected,
                mobile_user_agent=mobile_user_agent,
                requested_origin=requested_origin,
            )
        accounts = self.list_eligible_accounts(db, user)
        cats = self.category_repo.list_accessible_categories(db, user.id)
        categories = [EligibleCategoryResponse.model_validate(c) for c in cats]
        recent = self.repo.list_payments(db, user.id, limit=15)
        return SimulatorContextResponse(
            user_display_name=user.full_name,
            session=session_resp,
            accounts=accounts,
            categories=categories,
            recent_payments=[self._to_payment_response(p) for p in recent],
        )

    def initiate_payment(
        self,
        db: Session,
        user: User,
        req: DemoPaymentInitiateRequest,
        *,
        bound_session: DemoPaymentSession | None = None,
        actor: str = "mobile_session",
    ) -> DemoPaymentResponse:
        self._check_rate_limit("initiate_payment", user.id, max_requests=40)

        # Idempotent replay check before touching session or creating a second payment
        existing = self.repo.get_payment_by_idempotency(db, user.id, req.idempotency_key)
        if existing:
            return self._to_payment_response(existing, idempotent_replay=True)

        target_session_id = bound_session.id if bound_session else req.session_id
        session: DemoPaymentSession | None = None
        if target_session_id is not None:
            if bound_session and req.session_id and req.session_id != bound_session.id:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Payment session mismatch.",
                )
            session = self.repo.get_session_by_id(db, target_session_id, user.id, for_update=True)
            if not session:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Payment session not found.",
                )
            session = self._sync_session_expiry(db, session)
            if session.status == "expired":
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Payment session has expired. Generate a new QR code.",
                )
            if session.status == "revoked":
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Payment session was revoked.",
                )
            if session.single_use and session.status == "completed":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="This single-use payment session is already completed. Generate a new QR code.",
                )
            if session.status == "active":
                session.status = "connected"
                session.mobile_connected_at = dt.datetime.now(dt.UTC)

        # Validate account ownership and INR eligibility
        self._assert_active_account(db, user.id, req.account_id)

        if req.category_id is not None:
            cat = self.category_repo.get_by_id(db, req.category_id, user.id)
            if not cat:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Specified category was not found.",
                )

        date_tag = ist_today().strftime("%Y%m%d")
        payment_ref = f"DEMOUPI-{date_tag}-{secrets.token_hex(5).upper()}"

        payment = DemoPayment(
            user_id=user.id,
            session_id=session.id if session else None,
            account_id=req.account_id,
            category_id=req.category_id,
            direction=req.direction,
            amount=req.amount,
            currency=req.currency,
            merchant_payee=req.merchant_payee,
            simulated_upi_id=req.simulated_upi_id,
            description=req.description.strip() if req.description else None,
            status="CREATED",
            payment_reference=payment_ref,
            idempotency_key=req.idempotency_key,
        )
        try:
            self.repo.create_payment(db, payment)
            self.repo.add_event(
                db,
                DemoPaymentEvent(
                    payment_id=payment.id,
                    user_id=user.id,
                    from_status=None,
                    to_status="CREATED",
                    actor=actor,
                    note=f"Initiated {req.direction} demo UPI payment of ₹{req.amount:,.2f}.",
                ),
            )
            db.commit()
        except IntegrityError:
            db.rollback()
            replay = self.repo.get_payment_by_idempotency(db, user.id, req.idempotency_key)
            if replay:
                return self._to_payment_response(replay, idempotent_replay=True)
            raise

        reloaded = self.repo.get_payment_by_id(db, payment.id, user.id) or payment
        return self._to_payment_response(reloaded)

    def mark_pending(
        self,
        db: Session,
        user: User,
        payment_id: uuid.UUID,
        *,
        actor: str = "mobile_session",
    ) -> DemoPaymentResponse:
        payment = self.repo.get_payment_by_id(db, payment_id, user.id, for_update=True)
        if not payment:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Demo payment not found.",
            )
        if payment.status == "PENDING":
            return self._to_payment_response(payment, idempotent_replay=True)
        self._assert_transition(payment.status, "PENDING")
        prev = payment.status
        payment.status = "PENDING"
        payment.initiated_at = payment.initiated_at or dt.datetime.now(dt.UTC)
        self.repo.add_event(
            db,
            DemoPaymentEvent(
                payment_id=payment.id,
                user_id=user.id,
                from_status=prev,
                to_status="PENDING",
                actor=actor,
                note="Payment entered PENDING processing state.",
            ),
        )
        db.commit()
        reloaded = self.repo.get_payment_by_id(db, payment.id, user.id) or payment
        return self._to_payment_response(reloaded)

    def process_payment(
        self,
        db: Session,
        user: User,
        payment_id: uuid.UUID,
        req: DemoPaymentProcessRequest,
        *,
        actor: str = "simulator_engine",
    ) -> DemoPaymentResponse:
        self._check_rate_limit("process_payment", user.id, max_requests=40)

        payment = self.repo.get_payment_by_id(db, payment_id, user.id, for_update=True)
        if not payment:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Demo payment not found.",
            )

        # Idempotent callback handling for duplicate retries / double-taps
        if payment.status == "SUCCESSFUL" and req.outcome == "SUCCESSFUL":
            return self._to_payment_response(payment, idempotent_replay=True)
        if payment.status == "FAILED" and req.outcome == "FAILED":
            return self._to_payment_response(payment, idempotent_replay=True)
        if payment.status in {"SUCCESSFUL", "FAILED", "CANCELLED"}:
            self._assert_transition(payment.status, req.outcome)

        # Enforce explicit CREATED -> PENDING -> terminal transition
        now = dt.datetime.now(dt.UTC)
        if payment.status == "CREATED":
            self._assert_transition("CREATED", "PENDING")
            payment.status = "PENDING"
            payment.initiated_at = now
            self.repo.add_event(
                db,
                DemoPaymentEvent(
                    payment_id=payment.id,
                    user_id=user.id,
                    from_status="CREATED",
                    to_status="PENDING",
                    actor=actor,
                    note="Processing simulated UPI request.",
                ),
            )

        if req.simulated_pin_confirmed:
            payment.pin_verified_simulated = True

        # Lock account row to serialize concurrent payments cleanly
        account = self._assert_active_account(db, user.id, payment.account_id, lock=True)

        # Failure path (explicitly simulated OR insufficient asset balance)
        insufficient = (
            req.outcome == "SUCCESSFUL"
            and payment.direction == "outgoing"
            and account.account_type not in {"credit_card", "loan_liability"}
            and Decimal(payment.amount) > Decimal(account.current_balance)
        )
        if req.outcome == "FAILED" or insufficient:
            self._assert_transition("PENDING", "FAILED")
            reason = (
                f"Insufficient balance in '{account.name}' "
                f"(Available ₹{Decimal(account.current_balance):,.2f}, "
                f"requested ₹{Decimal(payment.amount):,.2f})."
                if insufficient
                else (req.failure_reason or "Simulated UPI decline / network timeout.")
            )
            payment.status = "FAILED"
            payment.failure_reason = reason[:255]
            payment.completed_at = now
            self.repo.add_event(
                db,
                DemoPaymentEvent(
                    payment_id=payment.id,
                    user_id=user.id,
                    from_status="PENDING",
                    to_status="FAILED",
                    actor=actor,
                    note=payment.failure_reason,
                ),
            )
            if payment.session_id:
                sess = self.repo.get_session_by_id(db, payment.session_id, user.id, for_update=True)
                if sess and sess.single_use and sess.status in {"active", "connected"}:
                    sess.status = "completed"
                    sess.completed_at = now
            db.commit()
            reloaded = self.repo.get_payment_by_id(db, payment.id, user.id) or payment
            return self._to_payment_response(reloaded)

        # SUCCESSFUL path: atomically post to existing TransactionService + double-entry LedgerService
        self._assert_transition("PENDING", "SUCCESSFUL")
        tx_type = "expense" if payment.direction == "outgoing" else "income"
        direction_word = "to" if payment.direction == "outgoing" else "from"
        desc = payment.description or f"UPI Demo {direction_word} {payment.merchant_payee}"
        note_parts = [
            f"[DEMO UPI] {payment.simulated_upi_id}",
            f"Ref: {payment.payment_reference}",
        ]
        if payment.description:
            note_parts.append(payment.description)
        notes = " | ".join(note_parts)

        try:
            tx_req = TransactionCreateRequest(
                account_id=account.id,
                transaction_type=tx_type,
                amount=Decimal(payment.amount),
                currency="INR",
                category_id=payment.category_id,
                description=desc[:255],
                merchant_payee=payment.merchant_payee,
                transaction_date=ist_today(),
                notes=notes,
            )
            tx_resp = self.transaction_service.create_transaction(
                db=db,
                user=user,
                req=tx_req,
                source="mobile_upi_simulator",
                external_reference=payment.payment_reference,
                commit=False,
            )
            payment.transaction_id = tx_resp.id
            payment.status = "SUCCESSFUL"
            payment.completed_at = now
            self.repo.add_event(
                db,
                DemoPaymentEvent(
                    payment_id=payment.id,
                    user_id=user.id,
                    from_status="PENDING",
                    to_status="SUCCESSFUL",
                    actor=actor,
                    note=f"Committed ledger transaction {tx_resp.id}.",
                ),
            )
            if payment.session_id:
                sess = self.repo.get_session_by_id(db, payment.session_id, user.id, for_update=True)
                if sess and sess.single_use and sess.status in {"active", "connected"}:
                    sess.status = "completed"
                    sess.completed_at = now

            BillRepository().create_notification(
                db,
                Notification(
                    user_id=user.id,
                    title=(
                        f"Demo UPI {'Paid' if tx_type == 'expense' else 'Received'}: "
                        f"{payment.merchant_payee}"
                    ),
                    message=(
                        f"{'Paid' if tx_type == 'expense' else 'Received'} ₹{Decimal(payment.amount):,.2f} "
                        f"via {account.name} (Ref: {payment.payment_reference})."
                    ),
                    notification_type=f"transaction_{tx_type}",
                    dedupe_key=f"upi-demo:{payment.id}",
                ),
            )
            db.commit()
        except Exception:
            db.rollback()
            raise

        reloaded = self.repo.get_payment_by_id(db, payment.id, user.id) or payment
        return self._to_payment_response(reloaded)

    def cancel_payment(
        self,
        db: Session,
        user: User,
        payment_id: uuid.UUID,
        req: DemoPaymentCancelRequest | None = None,
        *,
        actor: str = "mobile_session",
    ) -> DemoPaymentResponse:
        payment = self.repo.get_payment_by_id(db, payment_id, user.id, for_update=True)
        if not payment:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Demo payment not found.",
            )
        self._assert_transition(payment.status, "CANCELLED")
        now = dt.datetime.now(dt.UTC)
        reason = (req.reason.strip() if req and req.reason else None) or "Cancelled by user."
        payment.status = "CANCELLED"
        payment.failure_reason = reason[:255]
        payment.completed_at = now
        self.repo.add_event(
            db,
            DemoPaymentEvent(
                payment_id=payment.id,
                user_id=user.id,
                from_status="CREATED",
                to_status="CANCELLED",
                actor=actor,
                note=payment.failure_reason,
            ),
        )
        db.commit()
        reloaded = self.repo.get_payment_by_id(db, payment.id, user.id) or payment
        return self._to_payment_response(reloaded)

    def get_payment(
        self, db: Session, user: User, payment_id: uuid.UUID
    ) -> DemoPaymentResponse:
        payment = self.repo.get_payment_by_id(db, payment_id, user.id)
        if not payment:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Demo payment not found.",
            )
        return self._to_payment_response(payment)

    def list_payments(
        self,
        db: Session,
        user: User,
        *,
        session_id: uuid.UUID | None = None,
        limit: int = 50,
    ) -> DemoPaymentListResponse:
        items = self.repo.list_payments(db, user.id, session_id=session_id, limit=limit)
        return DemoPaymentListResponse(
            items=[self._to_payment_response(p) for p in items],
            total=len(items),
        )
