import re
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

_PIN_DIGITS_RE = re.compile(r"^(?:\d{4}|\d{6})$")
_VALID_AUTO_LOCK_SECONDS = {0, 60, 300, 900, 1800}


def _validate_pin_digits(value: str) -> str:
    if not isinstance(value, str) or not _PIN_DIGITS_RE.fullmatch(value):
        raise ValueError("PIN must contain exactly 4 or 6 numeric digits.")
    return value


class PinSecretMixin(BaseModel):
    """Prevents raw PIN values from appearing in repr/str debug output."""

    def __repr__(self) -> str:
        fields = [
            f"{k}=<redacted>" if "pin" in k and k not in {"pin_length", "pin_auto_lock_seconds"} else f"{k}={getattr(self, k)!r}"
            for k in self.__class__.model_fields
        ]
        return f"{self.__class__.__name__}({', '.join(fields)})"


class PinSetupRequest(PinSecretMixin):
    pin: str = Field(..., min_length=4, max_length=6)
    confirm_pin: str = Field(..., min_length=4, max_length=6)
    pin_length: Literal[4, 6] = 6

    @field_validator("pin", "confirm_pin")
    @classmethod
    def check_digits(cls, v: str) -> str:
        return _validate_pin_digits(v)

    @model_validator(mode="after")
    def validate_match_and_length(self) -> "PinSetupRequest":
        if len(self.pin) != self.pin_length:
            raise ValueError(f"PIN must be exactly {self.pin_length} digits.")
        if self.pin != self.confirm_pin:
            raise ValueError("PIN entries do not match.")
        return self


class PinVerifyRequest(PinSecretMixin):
    pin: str = Field(..., min_length=4, max_length=6)

    @field_validator("pin")
    @classmethod
    def check_digits(cls, v: str) -> str:
        return _validate_pin_digits(v)


class PinChangeRequest(PinSecretMixin):
    current_pin: str = Field(..., min_length=4, max_length=6)
    new_pin: str = Field(..., min_length=4, max_length=6)
    confirm_new_pin: str = Field(..., min_length=4, max_length=6)
    pin_length: Literal[4, 6] = 6

    @field_validator("current_pin", "new_pin", "confirm_new_pin")
    @classmethod
    def check_digits(cls, v: str) -> str:
        return _validate_pin_digits(v)

    @model_validator(mode="after")
    def validate_new_pin(self) -> "PinChangeRequest":
        if len(self.new_pin) != self.pin_length:
            raise ValueError(f"New PIN must be exactly {self.pin_length} digits.")
        if self.new_pin != self.confirm_new_pin:
            raise ValueError("New PIN entries do not match.")
        if self.current_pin == self.new_pin:
            raise ValueError("New PIN must be different from your current PIN.")
        return self


class PinDisableRequest(PinSecretMixin):
    password: str = Field(..., min_length=1, max_length=128)
    confirm: bool = True


class PinResetVerifyPasswordRequest(PinSecretMixin):
    password: str = Field(..., min_length=1, max_length=128)
    email_otp: str | None = Field(None, min_length=6, max_length=6)


class PinResetConfirmRequest(PinSecretMixin):
    reset_token: str = Field(..., min_length=10, max_length=128)
    new_pin: str = Field(..., min_length=4, max_length=6)
    confirm_new_pin: str = Field(..., min_length=4, max_length=6)
    pin_length: Literal[4, 6] = 6

    @field_validator("new_pin", "confirm_new_pin")
    @classmethod
    def check_digits(cls, v: str) -> str:
        return _validate_pin_digits(v)

    @model_validator(mode="after")
    def validate_match_and_length(self) -> "PinResetConfirmRequest":
        if len(self.new_pin) != self.pin_length:
            raise ValueError(f"New PIN must be exactly {self.pin_length} digits.")
        if self.new_pin != self.confirm_new_pin:
            raise ValueError("New PIN entries do not match.")
        return self


class PinSecuritySettingsUpdateRequest(BaseModel):
    pin_auto_lock_seconds: int | None = None
    pin_require_for_sensitive_actions: bool | None = None

    @field_validator("pin_auto_lock_seconds")
    @classmethod
    def validate_timeout(cls, v: int | None) -> int | None:
        if v is not None and v not in _VALID_AUTO_LOCK_SECONDS:
            raise ValueError(
                "Auto-lock timeout must be one of 0 (immediately), 60, 300, 900, or 1800 seconds."
            )
        return v


class PinStatusResponse(BaseModel):
    pin_enabled: bool
    pin_length: int
    pin_setup_required: bool
    is_locked: bool
    is_rate_locked: bool = False
    retry_after_seconds: int | None = None
    attempts_remaining: int | None = None
    pin_updated_at: datetime | None = None
    pin_last_verified_at: datetime | None = None
    pin_auto_lock_seconds: int = 300
    pin_require_for_sensitive_actions: bool = False
    last_activity_at: datetime | None = None


class PinVerifyResponse(BaseModel):
    ok: bool
    message: str
    unlocked: bool = False
    locked: bool = False
    retry_after_seconds: int | None = None
    attempts_left: int | None = None


class PinResetChallengeResponse(BaseModel):
    message: str
    reset_token: str | None = None
    expires_in_seconds: int
    email_otp_sent: bool = False


class PinReauthResponse(BaseModel):
    reauth_token: str
    expires_in_seconds: int
