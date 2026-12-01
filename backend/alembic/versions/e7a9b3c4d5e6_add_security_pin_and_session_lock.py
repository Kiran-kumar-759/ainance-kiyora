"""add security pin and session lock columns

Revision ID: e7a9b3c4d5e6
Revises: d4b7e91f2a10
Create Date: 2026-12-01 16:20:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "e7a9b3c4d5e6"
down_revision: str | Sequence[str] | None = "d4b7e91f2a10"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # User security PIN fields
    op.add_column("users", sa.Column("pin_hash", sa.String(length=255), nullable=True))
    op.add_column(
        "users",
        sa.Column("pin_length", sa.Integer(), server_default="6", nullable=False),
    )
    op.add_column(
        "users",
        sa.Column("pin_enabled", sa.Boolean(), server_default=sa.false(), nullable=False),
    )
    op.add_column(
        "users",
        sa.Column("pin_created_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "users",
        sa.Column("pin_updated_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "users",
        sa.Column("pin_failed_attempts", sa.Integer(), server_default="0", nullable=False),
    )
    op.add_column(
        "users",
        sa.Column("pin_locked_until", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "users",
        sa.Column("pin_last_verified_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "users",
        sa.Column("pin_auto_lock_seconds", sa.Integer(), server_default="300", nullable=False),
    )
    op.add_column(
        "users",
        sa.Column(
            "pin_require_for_sensitive_actions",
            sa.Boolean(),
            server_default=sa.false(),
            nullable=False,
        ),
    )

    # Server-enforced session PIN lock & activity tracking
    op.add_column(
        "user_sessions",
        sa.Column("pin_verified_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "user_sessions",
        sa.Column("pin_locked_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "user_sessions",
        sa.Column("is_pin_locked", sa.Boolean(), server_default=sa.false(), nullable=False),
    )
    op.add_column(
        "user_sessions",
        sa.Column(
            "last_activity_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("CURRENT_TIMESTAMP"),
            nullable=False,
        ),
    )

    # Single-use PIN reset / email OTP / sensitive-reauth token table
    op.create_table(
        "pin_reset_tokens",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("session_id", sa.Uuid(), nullable=True),
        sa.Column("purpose", sa.String(length=32), nullable=False),
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["session_id"], ["user_sessions.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("token_hash"),
    )
    op.create_index(
        "ix_pin_reset_tokens_user_id",
        "pin_reset_tokens",
        ["user_id"],
        unique=False,
    )
    op.create_index(
        "ix_pin_reset_tokens_session_id",
        "pin_reset_tokens",
        ["session_id"],
        unique=False,
    )
    op.create_index(
        "ix_pin_reset_tokens_token_hash",
        "pin_reset_tokens",
        ["token_hash"],
        unique=True,
    )


def downgrade() -> None:
    op.drop_index("ix_pin_reset_tokens_token_hash", table_name="pin_reset_tokens")
    op.drop_index("ix_pin_reset_tokens_session_id", table_name="pin_reset_tokens")
    op.drop_index("ix_pin_reset_tokens_user_id", table_name="pin_reset_tokens")
    op.drop_table("pin_reset_tokens")

    op.drop_column("user_sessions", "last_activity_at")
    op.drop_column("user_sessions", "is_pin_locked")
    op.drop_column("user_sessions", "pin_locked_at")
    op.drop_column("user_sessions", "pin_verified_at")

    op.drop_column("users", "pin_require_for_sensitive_actions")
    op.drop_column("users", "pin_auto_lock_seconds")
    op.drop_column("users", "pin_last_verified_at")
    op.drop_column("users", "pin_locked_until")
    op.drop_column("users", "pin_failed_attempts")
    op.drop_column("users", "pin_updated_at")
    op.drop_column("users", "pin_created_at")
    op.drop_column("users", "pin_enabled")
    op.drop_column("users", "pin_length")
    op.drop_column("users", "pin_hash")
