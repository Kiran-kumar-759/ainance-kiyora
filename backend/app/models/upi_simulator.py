import datetime as dt
import uuid
from decimal import Decimal
from typing import TYPE_CHECKING

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    Numeric,
    String,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base

if TYPE_CHECKING:
    from app.models.finance import FinancialAccount, FinancialCategory, FinancialTransaction
    from app.models.user import User


class DemoPaymentSession(Base):
    """
    Short-lived, cryptographically random desktop-to-mobile QR payment session.
    Only the SHA-256 hash of the session token is stored in PostgreSQL.
    """

    __tablename__ = "demo_payment_sessions"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    selected_account_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid,
        ForeignKey("financial_accounts.id", ondelete="SET NULL"),
        nullable=True,
    )
    status: Mapped[str] = mapped_column(
        String(20), default="active", nullable=False
    )  # active, connected, completed, expired, revoked
    single_use: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    mobile_user_agent: Mapped[str | None] = mapped_column(String(255), nullable=True)
    mobile_connected_at: Mapped[dt.datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    expires_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), index=True, nullable=False
    )
    completed_at: Mapped[dt.datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    revoked_at: Mapped[dt.datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: dt.datetime.now(dt.UTC),
        nullable=False,
    )
    updated_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: dt.datetime.now(dt.UTC),
        onupdate=lambda: dt.datetime.now(dt.UTC),
        nullable=False,
    )

    user: Mapped["User"] = relationship("User")
    selected_account: Mapped["FinancialAccount | None"] = relationship("FinancialAccount")
    payments: Mapped[list["DemoPayment"]] = relationship(
        "DemoPayment",
        back_populates="session",
        order_by="DemoPayment.created_at.desc()",
    )

    __table_args__ = (
        Index("ix_demo_payment_sessions_user_status", "user_id", "status"),
    )


class DemoPayment(Base):
    """
    Simulated mobile UPI payment record with explicit lifecycle transitions and
    atomic linkage to FinancialTransaction upon SUCCESSFUL completion only.
    """

    __tablename__ = "demo_payments"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    session_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid,
        ForeignKey("demo_payment_sessions.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    account_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("financial_accounts.id", ondelete="RESTRICT"),
        index=True,
        nullable=False,
    )
    transaction_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid,
        ForeignKey("financial_transactions.id", ondelete="SET NULL"),
        unique=True,
        index=True,
        nullable=True,
    )
    category_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid,
        ForeignKey("financial_categories.id", ondelete="SET NULL"),
        nullable=True,
    )
    direction: Mapped[str] = mapped_column(
        String(20), default="outgoing", nullable=False
    )  # outgoing, incoming
    amount: Mapped[Decimal] = mapped_column(Numeric(19, 2), nullable=False)
    currency: Mapped[str] = mapped_column(String(3), default="INR", nullable=False)
    merchant_payee: Mapped[str] = mapped_column(String(150), nullable=False)
    simulated_upi_id: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str | None] = mapped_column(String(255), nullable=True)
    status: Mapped[str] = mapped_column(
        String(20), default="CREATED", nullable=False
    )  # CREATED, PENDING, SUCCESSFUL, FAILED, CANCELLED
    payment_reference: Mapped[str] = mapped_column(
        String(64), unique=True, index=True, nullable=False
    )
    idempotency_key: Mapped[str] = mapped_column(String(100), nullable=False)
    failure_reason: Mapped[str | None] = mapped_column(String(255), nullable=True)
    pin_verified_simulated: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    initiated_at: Mapped[dt.datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    completed_at: Mapped[dt.datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: dt.datetime.now(dt.UTC),
        nullable=False,
    )
    updated_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: dt.datetime.now(dt.UTC),
        onupdate=lambda: dt.datetime.now(dt.UTC),
        nullable=False,
    )

    user: Mapped["User"] = relationship("User")
    session: Mapped["DemoPaymentSession | None"] = relationship(
        "DemoPaymentSession", back_populates="payments"
    )
    account: Mapped["FinancialAccount"] = relationship("FinancialAccount")
    category: Mapped["FinancialCategory | None"] = relationship("FinancialCategory")
    transaction: Mapped["FinancialTransaction | None"] = relationship("FinancialTransaction")
    events: Mapped[list["DemoPaymentEvent"]] = relationship(
        "DemoPaymentEvent",
        back_populates="payment",
        cascade="all, delete-orphan",
        order_by="DemoPaymentEvent.created_at.asc()",
    )

    __table_args__ = (
        UniqueConstraint("user_id", "idempotency_key", name="uq_demo_payments_user_idempotency"),
        Index("ix_demo_payments_user_status_created", "user_id", "status", "created_at"),
    )


class DemoPaymentEvent(Base):
    """Immutable audit trail for every simulated payment state transition."""

    __tablename__ = "demo_payment_events"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    payment_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("demo_payments.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    from_status: Mapped[str | None] = mapped_column(String(20), nullable=True)
    to_status: Mapped[str] = mapped_column(String(20), nullable=False)
    actor: Mapped[str] = mapped_column(String(40), nullable=False)
    note: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: dt.datetime.now(dt.UTC),
        nullable=False,
    )

    payment: Mapped["DemoPayment"] = relationship("DemoPayment", back_populates="events")
    user: Mapped["User"] = relationship("User")
