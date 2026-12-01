from fastapi import APIRouter, Depends, Request, status
from sqlalchemy.orm import Session

from app.api.deps import (
    get_current_session_and_user,
    get_db,
    require_sensitive_pin_reauth,
    require_unlocked_session,
    verify_csrf,
)
from app.models.auth import UserSession
from app.models.user import User
from app.schemas.pin import (
    PinChangeRequest,
    PinDisableRequest,
    PinReauthResponse,
    PinResetChallengeResponse,
    PinResetConfirmRequest,
    PinResetVerifyPasswordRequest,
    PinSecuritySettingsUpdateRequest,
    PinSetupRequest,
    PinStatusResponse,
    PinVerifyRequest,
    PinVerifyResponse,
)
from app.services.pin_service import PinService

router = APIRouter(prefix="/auth/pin", tags=["Security PIN"])
pin_service = PinService()


@router.get("/status", response_model=PinStatusResponse, summary="Get user Security PIN and lock state")
def get_pin_status(
    session_and_user: tuple[UserSession, User] = Depends(get_current_session_and_user),
    db: Session = Depends(get_db),
):
    """Returns server-enforced PIN configuration, lockout timers, and current session lock status."""
    session, user = session_and_user
    return pin_service.get_status(db, session, user)


@router.post(
    "/setup",
    response_model=PinStatusResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Configure initial 4- or 6-digit Security PIN",
)
def setup_pin(
    req: PinSetupRequest,
    session_and_user: tuple[UserSession, User] = Depends(get_current_session_and_user),
    db: Session = Depends(get_db),
    _: None = Depends(verify_csrf),
):
    """Stores a peppered Argon2id hash of the user's confirmed numeric PIN and unlocks session."""
    session, user = session_and_user
    return pin_service.setup_pin(db, session, user, req)


@router.post("/verify", response_model=PinVerifyResponse, summary="Verify Security PIN and unlock session")
def verify_pin(
    req: PinVerifyRequest,
    request: Request,
    session_and_user: tuple[UserSession, User] = Depends(get_current_session_and_user),
    db: Session = Depends(get_db),
    _: None = Depends(verify_csrf),
):
    """Verifies PIN against PostgreSQL Argon2id hash with rate limiting and progressive lockout."""
    session, user = session_and_user
    client_ip = request.client.host if request.client else None
    return pin_service.verify_and_unlock(db, session, user, req, client_ip=client_ip)


@router.post("/lock", response_model=PinStatusResponse, summary="Lock the current authenticated session")
def lock_session(
    session_and_user: tuple[UserSession, User] = Depends(get_current_session_and_user),
    db: Session = Depends(get_db),
    _: None = Depends(verify_csrf),
):
    """Marks the current browser session PIN-locked in PostgreSQL while keeping account auth intact."""
    session, user = session_and_user
    return pin_service.lock_session(db, session, user)


@router.post("/activity", response_model=PinStatusResponse, summary="Record active session interaction")
def record_pin_activity(
    session_and_user: tuple[UserSession, User] = Depends(get_current_session_and_user),
    db: Session = Depends(get_db),
    _: None = Depends(verify_csrf),
):
    """Updates last user activity timestamp for the current unlocked session."""
    session, user = session_and_user
    return pin_service.record_activity(db, session, user)


@router.post("/change", response_model=PinStatusResponse, summary="Change Security PIN")
def change_pin(
    req: PinChangeRequest,
    request: Request,
    session_and_user: tuple[UserSession, User] = Depends(get_current_session_and_user),
    db: Session = Depends(get_db),
    _unlocked: User = Depends(require_unlocked_session),
    _: None = Depends(verify_csrf),
):
    """Verifies current PIN and replaces stored Argon2id PIN hash with confirmed new PIN."""
    session, user = session_and_user
    client_ip = request.client.host if request.client else None
    return pin_service.change_pin(db, session, user, req, client_ip=client_ip)


@router.post("/disable", response_model=PinStatusResponse, summary="Disable Security PIN")
def disable_pin(
    req: PinDisableRequest,
    request: Request,
    session_and_user: tuple[UserSession, User] = Depends(get_current_session_and_user),
    db: Session = Depends(get_db),
    _unlocked: User = Depends(require_unlocked_session),
    _: None = Depends(verify_csrf),
):
    """Disables Security PIN after verifying account password and explicit confirmation."""
    session, user = session_and_user
    client_ip = request.client.host if request.client else None
    return pin_service.disable_pin(db, session, user, req, client_ip=client_ip)


@router.post(
    "/forgot/request-otp",
    response_model=PinResetChallengeResponse,
    summary="Request single-use email OTP for PIN recovery",
)
def request_pin_recovery_otp(
    request: Request,
    session_and_user: tuple[UserSession, User] = Depends(get_current_session_and_user),
    db: Session = Depends(get_db),
    _: None = Depends(verify_csrf),
):
    """Dispatches a single-use 6-digit email recovery OTP to the authenticated user's email."""
    _, user = session_and_user
    client_ip = request.client.host if request.client else None
    return pin_service.request_recovery_email_otp(db, user, client_ip=client_ip)


@router.post(
    "/forgot/verify-password",
    response_model=PinResetChallengeResponse,
    summary="Reauthenticate with password for Security PIN reset",
)
def verify_password_for_pin_reset(
    req: PinResetVerifyPasswordRequest,
    request: Request,
    session_and_user: tuple[UserSession, User] = Depends(get_current_session_and_user),
    db: Session = Depends(get_db),
    _: None = Depends(verify_csrf),
):
    """Verifies account password (and optional email OTP) and issues a single-use PIN reset token."""
    session, user = session_and_user
    client_ip = request.client.host if request.client else None
    return pin_service.verify_password_for_pin_reset(
        db, session, user, req, client_ip=client_ip
    )


@router.post(
    "/forgot/reset",
    response_model=PinStatusResponse,
    summary="Set new Security PIN after recovery reauthentication",
)
def confirm_pin_reset(
    req: PinResetConfirmRequest,
    session_and_user: tuple[UserSession, User] = Depends(get_current_session_and_user),
    db: Session = Depends(get_db),
    _: None = Depends(verify_csrf),
):
    """Consumes single-use PIN reset token, sets new Argon2id PIN hash, revokes other sessions, and unlocks."""
    session, user = session_and_user
    return pin_service.confirm_pin_reset(db, session, user, req)


@router.patch(
    "/settings",
    response_model=PinStatusResponse,
    summary="Update auto-lock timeout and sensitive-action protection",
)
def update_pin_security_settings(
    req: PinSecuritySettingsUpdateRequest,
    session_and_user: tuple[UserSession, User] = Depends(get_current_session_and_user),
    db: Session = Depends(get_db),
    _unlocked: User = Depends(require_unlocked_session),
    _reauth: None = Depends(require_sensitive_pin_reauth),
    _: None = Depends(verify_csrf),
):
    """Updates Security PIN auto-lock timeout and sensitive action verification settings."""
    session, user = session_and_user
    return pin_service.update_security_settings(db, session, user, req)


@router.post(
    "/reauth",
    response_model=PinReauthResponse,
    summary="Issue short-lived token to authorize a sensitive operation",
)
def reauth_sensitive_action(
    req: PinVerifyRequest,
    request: Request,
    session_and_user: tuple[UserSession, User] = Depends(get_current_session_and_user),
    db: Session = Depends(get_db),
    _: None = Depends(verify_csrf),
):
    """Verifies Security PIN and issues a short-lived single-use sensitive-action token."""
    session, user = session_and_user
    client_ip = request.client.host if request.client else None
    return pin_service.create_sensitive_reauth_token(
        db, session, user, req, client_ip=client_ip
    )
