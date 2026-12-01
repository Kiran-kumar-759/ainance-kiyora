import asyncio
import datetime as dt
import json
import uuid
from dataclasses import dataclass

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.api.deps import (
    get_current_session_and_user,
    get_db,
    get_session_token_from_cookie_or_header,
    pin_service,
    require_unlocked_session,
    verify_csrf,
)
from app.core.security import hash_token
from app.db.session import SessionLocal
from app.models.upi_simulator import DemoPaymentSession
from app.models.user import User
from app.repositories.upi_simulator.upi_repository import UpiSimulatorRepository
from app.schemas.upi_simulator import (
    DemoPaymentCancelRequest,
    DemoPaymentInitiateRequest,
    DemoPaymentListResponse,
    DemoPaymentProcessRequest,
    DemoPaymentResponse,
    DemoPaymentSessionCreateRequest,
    DemoPaymentSessionResponse,
    EligibleAccountResponse,
    SimulatorContextResponse,
)
from app.services.upi_simulator.simulator_service import UpiSimulatorService

router = APIRouter(prefix="/upi-simulator", tags=["Mobile UPI Simulator (Demo)"])
simulator_service = UpiSimulatorService()
_upi_repo = UpiSimulatorRepository()


@dataclass
class UpiActor:
    user: User
    session: DemoPaymentSession | None = None
    actor_name: str = "desktop_user"


def resolve_upi_actor(
    request: Request,
    db: Session = Depends(get_db),
    raw_auth_token: str | None = Depends(get_session_token_from_cookie_or_header),
    upi_session_token: str | None = Header(None, alias="X-UPI-Session-Token"),
) -> UpiActor:
    """
    Authenticates requests via either:
      1) Short-lived cryptographically random QR payment session token (`X-UPI-Session-Token`), OR
      2) Standard authenticated user session (cookie / Bearer).
    If both are supplied, verifies they belong to the exact same user.
    """
    cookie_session = None
    cookie_user: User | None = None
    if raw_auth_token:
        cookie_session, cookie_user = get_current_session_and_user(db=db, raw_token=raw_auth_token)

    if upi_session_token:
        session = _upi_repo.get_session_by_token_hash(db, hash_token(upi_session_token.strip()))
        if not session or session.revoked_at is not None or session.status == "revoked":
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Payment session is invalid or has been revoked.",
            )
        now = dt.datetime.now(dt.UTC)
        exp = session.expires_at if session.expires_at.tzinfo else session.expires_at.replace(tzinfo=dt.UTC)
        if exp <= now or session.status == "expired":
            if session.status in {"active", "connected"}:
                session.status = "expired"
                db.commit()
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Payment session has expired. Generate a new QR code.",
            )
        if cookie_user is not None and cookie_user.id != session.user_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Payment session does not belong to the authenticated user.",
            )
        if not session.user or not session.user.is_active:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="User account is inactive or not found.",
            )
        return UpiActor(user=session.user, session=session, actor_name="mobile_session")

    if cookie_user is not None and cookie_session is not None:
        is_passive = request.headers.get("X-Passive-Poll") == "1"
        pin_service.enforce_unlocked_session(db, cookie_session, cookie_user, is_passive_poll=is_passive)
        return UpiActor(user=cookie_user, session=None, actor_name="desktop_user")

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Authentication or valid payment session token required.",
    )


def _request_origin(request: Request) -> str | None:
    origin = request.headers.get("origin")
    if origin:
        return origin
    forwarded_host = request.headers.get("x-forwarded-host")
    forwarded_proto = request.headers.get("x-forwarded-proto")
    if forwarded_host:
        proto = forwarded_proto or request.url.scheme or "http"
        return f"{proto}://{forwarded_host}"
    return None


@router.post(
    "/sessions",
    response_model=DemoPaymentSessionResponse,
    summary="Create short-lived desktop-to-mobile QR payment session",
)
def create_payment_session(
    req: DemoPaymentSessionCreateRequest,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_unlocked_session),
    _: None = Depends(verify_csrf),
):
    return simulator_service.create_session(
        db,
        current_user,
        req,
        requested_origin=_request_origin(request),
    )


@router.get(
    "/sessions",
    response_model=list[DemoPaymentSessionResponse],
    summary="List recent mobile QR payment sessions",
)
def list_payment_sessions(
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_unlocked_session),
):
    return simulator_service.list_sessions(
        db, current_user, requested_origin=_request_origin(request)
    )


@router.get(
    "/sessions/{session_id}",
    response_model=DemoPaymentSessionResponse,
    summary="Get payment session status and latest payment",
)
def get_payment_session(
    session_id: uuid.UUID,
    request: Request,
    mark_connected: bool = Query(False),
    db: Session = Depends(get_db),
    actor: UpiActor = Depends(resolve_upi_actor),
):
    if actor.session and actor.session.id != session_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Token is not valid for this payment session.",
        )
    return simulator_service.get_session(
        db,
        actor.user,
        session_id,
        mark_connected=mark_connected,
        mobile_user_agent=request.headers.get("user-agent"),
        requested_origin=_request_origin(request),
    )


@router.get(
    "/sessions/{session_id}/events",
    summary="Stream real-time payment session updates via Server-Sent Events",
)
async def stream_payment_session_events(
    session_id: uuid.UUID,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_unlocked_session),
):
    # Verify ownership immediately before opening stream
    initial = simulator_service.get_session(
        db, current_user, session_id, requested_origin=_request_origin(request)
    )
    req_origin = _request_origin(request)

    async def event_stream():
        last_fingerprint = ""
        ticks = 0
        while ticks < 180:  # Up to ~3 minutes per stream connection
            if await request.is_disconnected():
                break
            poll_db = SessionLocal()
            try:
                snap = simulator_service.get_session(
                    poll_db, current_user, session_id, requested_origin=req_origin
                )
                latest_id = str(snap.latest_payment.id) if snap.latest_payment else ""
                latest_status = snap.latest_payment.status if snap.latest_payment else ""
                latest_tx = str(snap.latest_payment.transaction_id) if snap.latest_payment and snap.latest_payment.transaction_id else ""
                fingerprint = f"{snap.status}|{latest_id}|{latest_status}|{latest_tx}"
                if fingerprint != last_fingerprint:
                    last_fingerprint = fingerprint
                    payload = snap.model_dump(mode="json")
                    yield f"event: session_update\ndata: {json.dumps(payload)}\n\n"
                elif ticks % 10 == 0:
                    yield ": heartbeat\n\n"

                if snap.status in {"completed", "expired", "revoked"} and latest_status in {"", "SUCCESSFUL", "FAILED", "CANCELLED"}:
                    if ticks > 0:
                        break
            except HTTPException:
                break
            finally:
                poll_db.close()

            ticks += 1
            await asyncio.sleep(1.0)

    _ = initial
    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post(
    "/sessions/{session_id}/revoke",
    response_model=DemoPaymentSessionResponse,
    summary="Revoke an active mobile payment session",
)
def revoke_payment_session(
    session_id: uuid.UUID,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_unlocked_session),
    _: None = Depends(verify_csrf),
):
    return simulator_service.revoke_session(
        db, current_user, session_id, requested_origin=_request_origin(request)
    )


@router.get(
    "/accounts",
    response_model=list[EligibleAccountResponse],
    summary="List user's eligible active INR accounts",
)
def list_eligible_accounts(
    db: Session = Depends(get_db),
    actor: UpiActor = Depends(resolve_upi_actor),
):
    return simulator_service.list_eligible_accounts(db, actor.user)


@router.get(
    "/context",
    response_model=SimulatorContextResponse,
    summary="Retrieve full mobile simulator context (accounts, categories, session, history)",
)
def get_simulator_context(
    request: Request,
    session_id: uuid.UUID | None = Query(None),
    mark_connected: bool = Query(False),
    db: Session = Depends(get_db),
    actor: UpiActor = Depends(resolve_upi_actor),
):
    target_session = actor.session
    if target_session is None and session_id is not None:
        target_session = _upi_repo.get_session_by_id(db, session_id, actor.user.id)
        if not target_session:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Payment session not found.",
            )
    elif actor.session and session_id and actor.session.id != session_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Token is not valid for this payment session.",
        )

    return simulator_service.get_context(
        db,
        actor.user,
        session=target_session,
        requested_origin=_request_origin(request),
        mark_connected=mark_connected,
        mobile_user_agent=request.headers.get("user-agent"),
    )


@router.post(
    "/payments",
    response_model=DemoPaymentResponse,
    summary="Initiate a simulated UPI payment (CREATED)",
)
def initiate_demo_payment(
    req: DemoPaymentInitiateRequest,
    db: Session = Depends(get_db),
    actor: UpiActor = Depends(resolve_upi_actor),
    _: None = Depends(verify_csrf),
):
    return simulator_service.initiate_payment(
        db,
        actor.user,
        req,
        bound_session=actor.session,
        actor=actor.actor_name,
    )


@router.post(
    "/payments/{payment_id}/pending",
    response_model=DemoPaymentResponse,
    summary="Transition payment from CREATED to PENDING",
)
def mark_demo_payment_pending(
    payment_id: uuid.UUID,
    db: Session = Depends(get_db),
    actor: UpiActor = Depends(resolve_upi_actor),
    _: None = Depends(verify_csrf),
):
    return simulator_service.mark_pending(db, actor.user, payment_id, actor=actor.actor_name)


@router.post(
    "/payments/{payment_id}/process",
    response_model=DemoPaymentResponse,
    summary="Process simulated UPI payment result (SUCCESSFUL or FAILED)",
)
def process_demo_payment(
    payment_id: uuid.UUID,
    req: DemoPaymentProcessRequest,
    db: Session = Depends(get_db),
    actor: UpiActor = Depends(resolve_upi_actor),
    _: None = Depends(verify_csrf),
):
    return simulator_service.process_payment(
        db, actor.user, payment_id, req, actor=actor.actor_name
    )


@router.post(
    "/payments/{payment_id}/cancel",
    response_model=DemoPaymentResponse,
    summary="Cancel a CREATED payment (never posts to ledger)",
)
def cancel_demo_payment(
    payment_id: uuid.UUID,
    req: DemoPaymentCancelRequest | None = None,
    db: Session = Depends(get_db),
    actor: UpiActor = Depends(resolve_upi_actor),
    _: None = Depends(verify_csrf),
):
    return simulator_service.cancel_payment(
        db, actor.user, payment_id, req, actor=actor.actor_name
    )


@router.get(
    "/payments",
    response_model=DemoPaymentListResponse,
    summary="List simulated UPI payment history for authenticated user",
)
def list_demo_payments(
    session_id: uuid.UUID | None = Query(None),
    limit: int = Query(50, ge=1, le=100),
    db: Session = Depends(get_db),
    actor: UpiActor = Depends(resolve_upi_actor),
):
    return simulator_service.list_payments(
        db, actor.user, session_id=session_id, limit=limit
    )


@router.get(
    "/payments/{payment_id}",
    response_model=DemoPaymentResponse,
    summary="Retrieve a simulated UPI payment status and audit trail",
)
def get_demo_payment(
    payment_id: uuid.UUID,
    db: Session = Depends(get_db),
    actor: UpiActor = Depends(resolve_upi_actor),
):
    return simulator_service.get_payment(db, actor.user, payment_id)
