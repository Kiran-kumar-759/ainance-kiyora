from __future__ import annotations

import secrets
import uuid
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException, status
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.rate_limit import rate_limiter
from app.core.security import hash_pin, hash_token, verify_password, verify_pin
from app.models.auth import PinResetToken, UserSession
from app.models.user import User
from app.repositories.session_repository import SessionRepository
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
from app.services.email_service import email_service

_VALID_AUTO_LOCK_VALUES = {0, 60, 300, 900, 1800}


def _as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


class PinService:
    """
    Manages per-user Security PIN configuration, salted + peppered Argon2id hashing,
    rate-limited verification with progressive lockout, server-enforced inactivity lock,
    PIN recovery, and sensitive-action reauthentication.
    """

    def __init__(self, session_repo: SessionRepository | None = None):
        self.session_repo = session_repo or SessionRepository()

    def _compute_session_lock_state(
        self,
        db: Session,
        session: UserSession,
        user: User,
        *,
        commit_on_lock: bool = True,
    ) -> tuple[bool, int]:
        """
        Determines whether the current authenticated session is locked under the user's PIN policy.
        Returns (is_locked, retry_after_seconds_if_rate_locked).
        """
        now = datetime.now(UTC)
        locked_until = _as_utc(user.pin_locked_until)
        rate_retry = 0
        if locked_until and locked_until > now:
            rate_retry = max(1, int((locked_until - now).total_seconds()))

        if not user.pin_enabled or not user.pin_hash:
            if session.is_pin_locked:
                session.is_pin_locked = False
                session.pin_locked_at = None
                if commit_on_lock:
                    db.commit()
            return False, rate_retry

        if session.is_pin_locked or session.pin_verified_at is None:
            return True, rate_retry

        timeout_seconds = int(user.pin_auto_lock_seconds)
        effective_timeout = 15 if timeout_seconds == 0 else timeout_seconds
        last_act = _as_utc(session.last_activity_at) or _as_utc(session.created_at) or now
        if (now - last_act).total_seconds() >= effective_timeout:
            session.is_pin_locked = True
            session.pin_locked_at = now
            if commit_on_lock:
                db.commit()
            return True, rate_retry

        return False, rate_retry

    def enforce_unlocked_session(
        self,
        db: Session,
        session: UserSession,
        user: User,
        *,
        is_passive_poll: bool = False,
    ) -> None:
        """
        Enforces server-side PIN lock before protected financial endpoints execute.
        Raises HTTP 423 Locked when PIN is enabled and the session is locked or idle-expired.
        """
        is_locked, _ = self._compute_session_lock_state(db, session, user, commit_on_lock=True)
        if is_locked:
            raise HTTPException(
                status_code=423,
                detail="Application is PIN locked. Verify your security PIN to continue.",
                headers={"X-App-Lock": "PIN_LOCKED"},
            )

        if not is_passive_poll:
            now = datetime.now(UTC)
            last_act = _as_utc(session.last_activity_at)
            if last_act is None or (now - last_act).total_seconds() >= 5:
                session.last_activity_at = now
                db.commit()

    def get_status(
        self,
        db: Session,
        session: UserSession,
        user: User,
    ) -> PinStatusResponse:
        is_locked, rate_retry = self._compute_session_lock_state(
            db, session, user, commit_on_lock=True
        )
        attempts_remaining = (
            max(0, settings.PIN_MAX_FAILED_ATTEMPTS - int(user.pin_failed_attempts or 0))
            if user.pin_enabled
            else None
        )
        return PinStatusResponse(
            pin_enabled=bool(user.pin_enabled and user.pin_hash),
            pin_length=int(user.pin_length or settings.PIN_DEFAULT_LENGTH),
            pin_setup_required=bool(
                user.onboarding_completed and not user.pin_enabled and user.pin_created_at is None
            ),
            is_locked=is_locked,
            is_rate_locked=rate_retry > 0,
            retry_after_seconds=rate_retry if rate_retry > 0 else None,
            attempts_remaining=attempts_remaining,
            pin_updated_at=user.pin_updated_at,
            pin_last_verified_at=user.pin_last_verified_at,
            pin_auto_lock_seconds=int(
                user.pin_auto_lock_seconds
                if user.pin_auto_lock_seconds in _VALID_AUTO_LOCK_VALUES
                else settings.PIN_DEFAULT_AUTO_LOCK_SECONDS
            ),
            pin_require_for_sensitive_actions=bool(user.pin_require_for_sensitive_actions),
            last_activity_at=session.last_activity_at,
        )

    def setup_pin(
        self,
        db: Session,
        session: UserSession,
        user: User,
        req: PinSetupRequest,
    ) -> PinStatusResponse:
        """Sets the initial Security PIN for a user (or enables when currently disabled)."""
        if user.pin_enabled and user.pin_hash:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Security PIN is already configured. Use Change PIN instead.",
            )

        now = datetime.now(UTC)
        user.pin_hash = hash_pin(req.pin)
        user.pin_length = req.pin_length
        user.pin_enabled = True
        if user.pin_created_at is None:
            user.pin_created_at = now
        user.pin_updated_at = now
        user.pin_last_verified_at = now
        user.pin_failed_attempts = 0
        user.pin_locked_until = None
        if user.pin_auto_lock_seconds not in _VALID_AUTO_LOCK_VALUES:
            user.pin_auto_lock_seconds = settings.PIN_DEFAULT_AUTO_LOCK_SECONDS

        session.is_pin_locked = False
        session.pin_locked_at = None
        session.pin_verified_at = now
        session.last_activity_at = now

        db.add(user)
        db.add(session)
        db.commit()
        db.refresh(user)
        db.refresh(session)
        return self.get_status(db, session, user)

    def _assert_not_rate_limited(self, user: User, client_ip: str | None) -> None:
        now = datetime.now(UTC)
        locked_until = _as_utc(user.pin_locked_until)
        if locked_until and locked_until > now:
            retry_after = max(1, int((locked_until - now).total_seconds()))
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail={
                    "message": "Too many incorrect PIN attempts. Temporarily locked for your security.",
                    "locked": True,
                    "retry_after_seconds": retry_after,
                    "attempts_left": 0,
                },
                headers={"Retry-After": str(retry_after)},
            )

        rate_key = f"pin_verify:{user.id}:{client_ip or 'global'}"
        if not rate_limiter.is_allowed(rate_key, max_requests=10, window_seconds=60):
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail={
                    "message": "Too many PIN verification requests. Please wait a minute.",
                    "locked": True,
                    "retry_after_seconds": 60,
                    "attempts_left": 0,
                },
                headers={"Retry-After": "60"},
            )

    def _record_failed_pin_attempt(self, db: Session, user: User) -> tuple[bool, int | None, int]:
        now = datetime.now(UTC)
        attempts = int(user.pin_failed_attempts or 0) + 1
        user.pin_failed_attempts = attempts
        max_attempts = max(1, int(settings.PIN_MAX_FAILED_ATTEMPTS))

        if attempts >= max_attempts:
            exponent = min(4, attempts - max_attempts)
            lock_seconds = min(900, settings.PIN_LOCKOUT_BASE_SECONDS * (2**exponent))
            user.pin_locked_until = now + timedelta(seconds=lock_seconds)
            db.add(user)
            db.commit()
            return True, lock_seconds, 0

        db.add(user)
        db.commit()
        return False, None, max(0, max_attempts - attempts)

    def _reset_failed_attempts(self, user: User, now: datetime) -> None:
        user.pin_failed_attempts = 0
        user.pin_locked_until = None
        user.pin_last_verified_at = now

    def verify_and_unlock(
        self,
        db: Session,
        session: UserSession,
        user: User,
        req: PinVerifyRequest,
        client_ip: str | None = None,
    ) -> PinVerifyResponse:
        if not user.pin_enabled or not user.pin_hash:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Security PIN is not configured for this account.",
            )

        self._assert_not_rate_limited(user, client_ip)

        if not verify_pin(req.pin, user.pin_hash):
            is_locked, retry_after, attempts_left = self._record_failed_pin_attempt(db, user)
            if is_locked and retry_after is not None:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail={
                        "message": "Too many incorrect PIN attempts. Please try again later.",
                        "locked": True,
                        "retry_after_seconds": retry_after,
                        "attempts_left": 0,
                    },
                    headers={"Retry-After": str(retry_after)},
                )
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail={
                    "message": "Incorrect PIN. Please try again.",
                    "locked": False,
                    "attempts_left": attempts_left,
                },
            )

        now = datetime.now(UTC)
        self._reset_failed_attempts(user, now)
        session.is_pin_locked = False
        session.pin_locked_at = None
        session.pin_verified_at = now
        session.last_activity_at = now
        db.add(user)
        db.add(session)
        db.commit()
        return PinVerifyResponse(
            ok=True,
            unlocked=True,
            locked=False,
            message="Authentication successful.",
        )

    def lock_session(
        self,
        db: Session,
        session: UserSession,
        user: User,
    ) -> PinStatusResponse:
        now = datetime.now(UTC)
        if user.pin_enabled and user.pin_hash:
            session.is_pin_locked = True
            session.pin_locked_at = now
            db.add(session)
            db.commit()
            db.refresh(session)
        return self.get_status(db, session, user)

    def record_activity(
        self,
        db: Session,
        session: UserSession,
        user: User,
    ) -> PinStatusResponse:
        is_locked, _ = self._compute_session_lock_state(db, session, user, commit_on_lock=True)
        if is_locked:
            raise HTTPException(
                status_code=423,
                detail="Application is PIN locked. Verify your security PIN to continue.",
                headers={"X-App-Lock": "PIN_LOCKED"},
            )
        now = datetime.now(UTC)
        session.last_activity_at = now
        db.add(session)
        db.commit()
        return self.get_status(db, session, user)

    def change_pin(
        self,
        db: Session,
        session: UserSession,
        user: User,
        req: PinChangeRequest,
        client_ip: str | None = None,
    ) -> PinStatusResponse:
        if not user.pin_enabled or not user.pin_hash:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Security PIN is not currently enabled.",
            )

        self._assert_not_rate_limited(user, client_ip)
        if not verify_pin(req.current_pin, user.pin_hash):
            is_locked, retry_after, attempts_left = self._record_failed_pin_attempt(db, user)
            if is_locked and retry_after is not None:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail={
                        "message": "Too many incorrect PIN attempts. Temporarily locked.",
                        "locked": True,
                        "retry_after_seconds": retry_after,
                    },
                    headers={"Retry-After": str(retry_after)},
                )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Current PIN is incorrect ({attempts_left} attempt(s) remaining).",
            )

        now = datetime.now(UTC)
        user.pin_hash = hash_pin(req.new_pin)
        user.pin_length = req.pin_length
        user.pin_updated_at = now
        self._reset_failed_attempts(user, now)
        session.is_pin_locked = False
        session.pin_locked_at = None
        session.pin_verified_at = now
        session.last_activity_at = now
        db.add(user)
        db.add(session)
        db.commit()
        db.refresh(user)
        return self.get_status(db, session, user)

    def disable_pin(
        self,
        db: Session,
        session: UserSession,
        user: User,
        req: PinDisableRequest,
        client_ip: str | None = None,
    ) -> PinStatusResponse:
        if not req.confirm:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Confirmation is required to disable Security PIN.",
            )
        rate_key = f"pin_disable:{user.id}:{client_ip or 'global'}"
        if not rate_limiter.is_allowed(rate_key, max_requests=5, window_seconds=60):
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many attempts. Please wait a minute before trying again.",
            )
        if not verify_password(req.password, user.password_hash):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Account password is incorrect.",
            )

        now = datetime.now(UTC)
        user.pin_hash = None
        user.pin_enabled = False
        user.pin_failed_attempts = 0
        user.pin_locked_until = None
        user.pin_updated_at = now
        user.pin_require_for_sensitive_actions = False

        session.is_pin_locked = False
        session.pin_locked_at = None
        session.last_activity_at = now
        db.add(user)
        db.add(session)
        db.commit()
        db.refresh(user)
        return self.get_status(db, session, user)

    def _invalidate_tokens(self, db: Session, user_id: uuid.UUID, purpose: str) -> None:
        now = datetime.now(UTC)
        stmt = (
            update(PinResetToken)
            .where(
                PinResetToken.user_id == user_id,
                PinResetToken.purpose == purpose,
                PinResetToken.used_at.is_(None),
            )
            .values(used_at=now)
        )
        db.execute(stmt)
        db.commit()

    def request_recovery_email_otp(
        self,
        db: Session,
        user: User,
        client_ip: str | None = None,
    ) -> PinResetChallengeResponse:
        rate_key = f"pin_otp:{user.id}:{client_ip or 'global'}"
        if not rate_limiter.is_allowed(rate_key, max_requests=3, window_seconds=60):
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many recovery code requests. Please wait a minute.",
            )

        self._invalidate_tokens(db, user.id, "pin_email_otp")
        otp_code = f"{secrets.randbelow(1_000_000):06d}"
        ttl = max(60, settings.PIN_RESET_TOKEN_EXPIRE_MINUTES * 60)
        expires_at = datetime.now(UTC) + timedelta(seconds=ttl)

        rec = PinResetToken(
            user_id=user.id,
            purpose="pin_email_otp",
            token_hash=hash_token(f"{user.id}:otp:{otp_code}"),
            expires_at=expires_at,
        )
        db.add(rec)
        db.commit()

        sent = email_service.send_pin_recovery_otp_email(
            to_email=user.email,
            full_name=user.full_name,
            otp_code=otp_code,
            expire_minutes=settings.PIN_RESET_TOKEN_EXPIRE_MINUTES,
        )
        return PinResetChallengeResponse(
            message="If email delivery is configured, a 6-digit recovery code has been sent to your registered email.",
            expires_in_seconds=ttl,
            email_otp_sent=sent,
        )

    def verify_password_for_pin_reset(
        self,
        db: Session,
        session: UserSession,
        user: User,
        req: PinResetVerifyPasswordRequest,
        client_ip: str | None = None,
    ) -> PinResetChallengeResponse:
        rate_key = f"pin_reset_auth:{user.id}:{client_ip or 'global'}"
        if not rate_limiter.is_allowed(rate_key, max_requests=5, window_seconds=60):
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many PIN recovery attempts. Please wait a minute.",
            )

        if not verify_password(req.password, user.password_hash):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Account password verification failed.",
            )

        # If an email OTP was explicitly supplied, verify and atomically consume it
        if req.email_otp:
            now = datetime.now(UTC)
            otp_hash = hash_token(f"{user.id}:otp:{req.email_otp.strip()}")
            otp_rec = db.scalars(
                select(PinResetToken).where(
                    PinResetToken.user_id == user.id,
                    PinResetToken.purpose == "pin_email_otp",
                    PinResetToken.token_hash == otp_hash,
                    PinResetToken.used_at.is_(None),
                    PinResetToken.expires_at > now,
                )
            ).first()
            if not otp_rec:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Invalid or expired email recovery code.",
                )
            otp_rec.used_at = now
            db.add(otp_rec)

        self._invalidate_tokens(db, user.id, "pin_reset")
        raw_reset_token = secrets.token_urlsafe(32)
        ttl = max(60, settings.PIN_RESET_TOKEN_EXPIRE_MINUTES * 60)
        expires_at = datetime.now(UTC) + timedelta(seconds=ttl)

        token_rec = PinResetToken(
            user_id=user.id,
            session_id=session.id,
            purpose="pin_reset",
            token_hash=hash_token(raw_reset_token),
            expires_at=expires_at,
        )
        db.add(token_rec)
        db.commit()

        return PinResetChallengeResponse(
            message="Identity verified. You may now set a new Security PIN.",
            reset_token=raw_reset_token,
            expires_in_seconds=ttl,
            email_otp_sent=False,
        )

    def confirm_pin_reset(
        self,
        db: Session,
        session: UserSession,
        user: User,
        req: PinResetConfirmRequest,
    ) -> PinStatusResponse:
        now = datetime.now(UTC)
        token_hash_val = hash_token(req.reset_token.strip())
        stmt = (
            update(PinResetToken)
            .where(
                PinResetToken.user_id == user.id,
                PinResetToken.purpose == "pin_reset",
                PinResetToken.token_hash == token_hash_val,
                PinResetToken.used_at.is_(None),
                PinResetToken.expires_at > now,
            )
            .values(used_at=now)
        )
        claimed = db.execute(stmt)
        if claimed.rowcount != 1:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="PIN reset session has expired or is invalid. Please reauthenticate.",
            )

        user.pin_hash = hash_pin(req.new_pin)
        user.pin_length = req.pin_length
        user.pin_enabled = True
        if user.pin_created_at is None:
            user.pin_created_at = now
        user.pin_updated_at = now
        self._reset_failed_attempts(user, now)

        # Rotate all OTHER sessions for security hygiene; keep and unlock current recovered session
        self.session_repo.revoke_all_for_user(db, user.id, except_session_id=session.id)
        session.is_pin_locked = False
        session.pin_locked_at = None
        session.pin_verified_at = now
        session.last_activity_at = now

        db.add(user)
        db.add(session)
        db.commit()
        db.refresh(user)
        db.refresh(session)
        return self.get_status(db, session, user)

    def update_security_settings(
        self,
        db: Session,
        session: UserSession,
        user: User,
        req: PinSecuritySettingsUpdateRequest,
    ) -> PinStatusResponse:
        if req.pin_auto_lock_seconds is not None:
            user.pin_auto_lock_seconds = req.pin_auto_lock_seconds
        if req.pin_require_for_sensitive_actions is not None:
            if req.pin_require_for_sensitive_actions and not (user.pin_enabled and user.pin_hash):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Enable a Security PIN before turning on sensitive-action verification.",
                )
            user.pin_require_for_sensitive_actions = req.pin_require_for_sensitive_actions

        now = datetime.now(UTC)
        session.last_activity_at = now
        db.add(user)
        db.add(session)
        db.commit()
        db.refresh(user)
        return self.get_status(db, session, user)

    def create_sensitive_reauth_token(
        self,
        db: Session,
        session: UserSession,
        user: User,
        req: PinVerifyRequest,
        client_ip: str | None = None,
    ) -> PinReauthResponse:
        if not user.pin_enabled or not user.pin_hash:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Security PIN is not configured.",
            )
        self._assert_not_rate_limited(user, client_ip)
        if not verify_pin(req.pin, user.pin_hash):
            is_locked, retry_after, attempts_left = self._record_failed_pin_attempt(db, user)
            if is_locked and retry_after is not None:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail={
                        "message": "Too many incorrect PIN attempts. Temporarily locked.",
                        "locked": True,
                        "retry_after_seconds": retry_after,
                    },
                    headers={"Retry-After": str(retry_after)},
                )
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail={
                    "message": "Incorrect PIN. Please try again.",
                    "locked": False,
                    "attempts_left": attempts_left,
                },
            )

        now = datetime.now(UTC)
        self._reset_failed_attempts(user, now)
        session.is_pin_locked = False
        session.pin_locked_at = None
        session.pin_verified_at = now
        session.last_activity_at = now

        raw_reauth = secrets.token_urlsafe(32)
        ttl = max(30, int(settings.PIN_REAUTH_TOKEN_EXPIRE_SECONDS))
        rec = PinResetToken(
            user_id=user.id,
            session_id=session.id,
            purpose="sensitive_reauth",
            token_hash=hash_token(raw_reauth),
            expires_at=now + timedelta(seconds=ttl),
        )
        db.add(user)
        db.add(session)
        db.add(rec)
        db.commit()
        return PinReauthResponse(reauth_token=raw_reauth, expires_in_seconds=ttl)

    def consume_sensitive_reauth_token(
        self,
        db: Session,
        session: UserSession,
        user: User,
        reauth_token: str | None,
        *,
        always_when_pin_enabled: bool = False,
    ) -> None:
        if not (user.pin_enabled and user.pin_hash):
            return
        if not always_when_pin_enabled and not user.pin_require_for_sensitive_actions:
            return
        if not reauth_token or not reauth_token.strip():
            raise HTTPException(
                status_code=428,
                detail={
                    "message": "Security PIN verification is required before completing this sensitive action.",
                    "code": "PIN_REAUTH_REQUIRED",
                },
                headers={"X-PIN-Reauth-Required": "1"},
            )
        now = datetime.now(UTC)
        token_hash_val = hash_token(reauth_token.strip())
        stmt = (
            update(PinResetToken)
            .where(
                PinResetToken.user_id == user.id,
                PinResetToken.session_id == session.id,
                PinResetToken.purpose == "sensitive_reauth",
                PinResetToken.token_hash == token_hash_val,
                PinResetToken.used_at.is_(None),
                PinResetToken.expires_at > now,
            )
            .values(used_at=now)
        )
        res = db.execute(stmt)
        if res.rowcount != 1:
            raise HTTPException(
                status_code=428,
                detail={
                    "message": "Security PIN verification expired or invalid. Please re-enter your PIN.",
                    "code": "PIN_REAUTH_REQUIRED",
                },
                headers={"X-PIN-Reauth-Required": "1"},
            )
        db.commit()
