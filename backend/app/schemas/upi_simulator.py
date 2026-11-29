import datetime as dt
import re
import uuid
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

PaymentDirection = Literal["outgoing", "incoming"]
PaymentStatus = Literal["CREATED", "PENDING", "SUCCESSFUL", "FAILED", "CANCELLED"]
PaymentOutcome = Literal["SUCCESSFUL", "FAILED"]
SessionStatus = Literal["active", "connected", "completed", "expired", "revoked"]

_UPI_ID_RE = re.compile(r"^[A-Za-z0-9._-]{2,64}@[A-Za-z0-9.-]{2,40}$")


class DemoPaymentSessionCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    selected_account_id: uuid.UUID | None = None
    ttl_seconds: int = Field(600, ge=60, le=1800)
    single_use: bool = True
    frontend_origin: str | None = Field(None, max_length=255)


class DemoPaymentEventResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    payment_id: uuid.UUID
    from_status: str | None = None
    to_status: str
    actor: str
    note: str | None = None
    created_at: dt.datetime


class DemoPaymentResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    user_id: uuid.UUID
    session_id: uuid.UUID | None = None
    account_id: uuid.UUID
    account_name: str | None = None
    institution_name: str | None = None
    transaction_id: uuid.UUID | None = None
    category_id: uuid.UUID | None = None
    category_name: str | None = None
    direction: str
    amount: Decimal
    currency: str
    merchant_payee: str
    simulated_upi_id: str
    description: str | None = None
    status: str
    payment_reference: str
    idempotency_key: str
    failure_reason: str | None = None
    pin_verified_simulated: bool
    is_demo: bool = True
    demo_disclaimer: str = "DEMO PAYMENT — No real money is transferred."
    idempotent_replay: bool = False
    initiated_at: dt.datetime | None = None
    completed_at: dt.datetime | None = None
    created_at: dt.datetime
    updated_at: dt.datetime
    events: list[DemoPaymentEventResponse] = Field(default_factory=list)


class DemoPaymentListResponse(BaseModel):
    items: list[DemoPaymentResponse]
    total: int


class DemoPaymentSessionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    user_id: uuid.UUID
    status: str
    single_use: bool
    selected_account_id: uuid.UUID | None = None
    mobile_access_url: str
    qr_svg: str
    network_origin: str
    is_loopback_fallback: bool = False
    expires_at: dt.datetime
    mobile_connected_at: dt.datetime | None = None
    completed_at: dt.datetime | None = None
    revoked_at: dt.datetime | None = None
    created_at: dt.datetime
    session_token: str | None = None
    latest_payment: DemoPaymentResponse | None = None
    payments: list[DemoPaymentResponse] = Field(default_factory=list)
    demo_disclaimer: str = "DEMO PAYMENT — No real money is transferred."


class EligibleAccountResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    account_type: str
    institution_name: str | None = None
    account_identifier: str | None = None
    currency: str
    current_balance: Decimal
    source: str
    status: str


class EligibleCategoryResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    category_type: str
    icon: str | None = None
    color: str | None = None


class SimulatorContextResponse(BaseModel):
    demo_disclaimer: str = "DEMO PAYMENT — No real money is transferred."
    user_display_name: str
    session: DemoPaymentSessionResponse | None = None
    accounts: list[EligibleAccountResponse]
    categories: list[EligibleCategoryResponse]
    recent_payments: list[DemoPaymentResponse]


class DemoPaymentInitiateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    session_id: uuid.UUID | None = None
    account_id: uuid.UUID
    direction: PaymentDirection = "outgoing"
    amount: Decimal = Field(..., gt=Decimal("0.00"), le=Decimal("1000000.00"))
    currency: str = Field("INR", min_length=3, max_length=3)
    merchant_payee: str = Field(..., min_length=1, max_length=150)
    simulated_upi_id: str = Field(..., min_length=3, max_length=120)
    description: str | None = Field(None, max_length=255)
    category_id: uuid.UUID | None = None
    idempotency_key: str = Field(..., min_length=4, max_length=100)

    @field_validator("currency")
    @classmethod
    def validate_currency_inr(cls, value: str) -> str:
        norm = value.strip().upper()
        if norm != "INR":
            raise ValueError("Only INR currency is supported in the demo UPI simulator.")
        return norm

    @field_validator("amount")
    @classmethod
    def validate_amount_precision(cls, value: Decimal) -> Decimal:
        exp = value.as_tuple().exponent
        if isinstance(exp, int) and exp < -2:
            raise ValueError("Amount cannot have more than 2 decimal places.")
        return value.quantize(Decimal("0.01"))

    @field_validator("merchant_payee")
    @classmethod
    def validate_merchant(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Recipient or merchant name is required.")
        return cleaned

    @field_validator("simulated_upi_id")
    @classmethod
    def validate_upi_id(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if not _UPI_ID_RE.match(cleaned):
            raise ValueError("Simulated UPI ID must look like 'merchant@okaxis'.")
        return cleaned

    @field_validator("idempotency_key")
    @classmethod
    def validate_idempotency_key(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("idempotency_key is required.")
        return cleaned


class DemoPaymentProcessRequest(BaseModel):
    # Extra fields forbidden so no real UPI PIN string can ever be transmitted or stored
    model_config = ConfigDict(extra="forbid")

    outcome: PaymentOutcome = "SUCCESSFUL"
    simulated_pin_confirmed: bool = True
    failure_reason: str | None = Field(None, max_length=255)


class DemoPaymentCancelRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: str | None = Field(None, max_length=255)
