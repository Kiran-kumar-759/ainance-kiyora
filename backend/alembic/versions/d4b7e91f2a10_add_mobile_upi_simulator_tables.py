"""add mobile upi simulator tables

Revision ID: d4b7e91f2a10
Revises: a4dccf170d59
Create Date: 2026-11-29 21:45:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "d4b7e91f2a10"
down_revision: Union[str, Sequence[str], None] = "a4dccf170d59"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "demo_payment_sessions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("selected_account_id", sa.Uuid(), nullable=True),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("single_use", sa.Boolean(), nullable=False),
        sa.Column("mobile_user_agent", sa.String(length=255), nullable=True),
        sa.Column("mobile_connected_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["selected_account_id"], ["financial_accounts.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("token_hash"),
    )
    op.create_index(
        "ix_demo_payment_sessions_expires_at",
        "demo_payment_sessions",
        ["expires_at"],
        unique=False,
    )
    op.create_index(
        "ix_demo_payment_sessions_token_hash",
        "demo_payment_sessions",
        ["token_hash"],
        unique=True,
    )
    op.create_index(
        "ix_demo_payment_sessions_user_id",
        "demo_payment_sessions",
        ["user_id"],
        unique=False,
    )
    op.create_index(
        "ix_demo_payment_sessions_user_status",
        "demo_payment_sessions",
        ["user_id", "status"],
        unique=False,
    )

    op.create_table(
        "demo_payments",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("session_id", sa.Uuid(), nullable=True),
        sa.Column("account_id", sa.Uuid(), nullable=False),
        sa.Column("transaction_id", sa.Uuid(), nullable=True),
        sa.Column("category_id", sa.Uuid(), nullable=True),
        sa.Column("direction", sa.String(length=20), nullable=False),
        sa.Column("amount", sa.Numeric(precision=19, scale=2), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("merchant_payee", sa.String(length=150), nullable=False),
        sa.Column("simulated_upi_id", sa.String(length=120), nullable=False),
        sa.Column("description", sa.String(length=255), nullable=True),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("payment_reference", sa.String(length=64), nullable=False),
        sa.Column("idempotency_key", sa.String(length=100), nullable=False),
        sa.Column("failure_reason", sa.String(length=255), nullable=True),
        sa.Column("pin_verified_simulated", sa.Boolean(), nullable=False),
        sa.Column("initiated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["account_id"], ["financial_accounts.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["category_id"], ["financial_categories.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["session_id"], ["demo_payment_sessions.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["transaction_id"], ["financial_transactions.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("payment_reference"),
        sa.UniqueConstraint("transaction_id"),
        sa.UniqueConstraint("user_id", "idempotency_key", name="uq_demo_payments_user_idempotency"),
    )
    op.create_index("ix_demo_payments_account_id", "demo_payments", ["account_id"], unique=False)
    op.create_index(
        "ix_demo_payments_payment_reference", "demo_payments", ["payment_reference"], unique=True
    )
    op.create_index("ix_demo_payments_session_id", "demo_payments", ["session_id"], unique=False)
    op.create_index(
        "ix_demo_payments_transaction_id", "demo_payments", ["transaction_id"], unique=True
    )
    op.create_index("ix_demo_payments_user_id", "demo_payments", ["user_id"], unique=False)
    op.create_index(
        "ix_demo_payments_user_status_created",
        "demo_payments",
        ["user_id", "status", "created_at"],
        unique=False,
    )

    op.create_table(
        "demo_payment_events",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("payment_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("from_status", sa.String(length=20), nullable=True),
        sa.Column("to_status", sa.String(length=20), nullable=False),
        sa.Column("actor", sa.String(length=40), nullable=False),
        sa.Column("note", sa.String(length=255), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["payment_id"], ["demo_payments.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_demo_payment_events_payment_id", "demo_payment_events", ["payment_id"], unique=False
    )
    op.create_index(
        "ix_demo_payment_events_user_id", "demo_payment_events", ["user_id"], unique=False
    )


def downgrade() -> None:
    op.drop_index("ix_demo_payment_events_user_id", table_name="demo_payment_events")
    op.drop_index("ix_demo_payment_events_payment_id", table_name="demo_payment_events")
    op.drop_table("demo_payment_events")
    op.drop_index("ix_demo_payments_user_status_created", table_name="demo_payments")
    op.drop_index("ix_demo_payments_user_id", table_name="demo_payments")
    op.drop_index("ix_demo_payments_transaction_id", table_name="demo_payments")
    op.drop_index("ix_demo_payments_session_id", table_name="demo_payments")
    op.drop_index("ix_demo_payments_payment_reference", table_name="demo_payments")
    op.drop_index("ix_demo_payments_account_id", table_name="demo_payments")
    op.drop_table("demo_payments")
    op.drop_index("ix_demo_payment_sessions_user_status", table_name="demo_payment_sessions")
    op.drop_index("ix_demo_payment_sessions_user_id", table_name="demo_payment_sessions")
    op.drop_index("ix_demo_payment_sessions_token_hash", table_name="demo_payment_sessions")
    op.drop_index("ix_demo_payment_sessions_expires_at", table_name="demo_payment_sessions")
    op.drop_table("demo_payment_sessions")
