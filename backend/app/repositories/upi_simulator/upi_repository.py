import uuid

from sqlalchemy import desc, select
from sqlalchemy.orm import Session, joinedload

from app.models.upi_simulator import DemoPayment, DemoPaymentEvent, DemoPaymentSession


class UpiSimulatorRepository:
    """PostgreSQL repository for mobile UPI demo sessions, payments, and transition audit events."""

    def create_session(self, db: Session, session: DemoPaymentSession) -> DemoPaymentSession:
        db.add(session)
        db.flush()
        return session

    def get_session_by_id(
        self,
        db: Session,
        session_id: uuid.UUID,
        user_id: uuid.UUID | None = None,
        for_update: bool = False,
    ) -> DemoPaymentSession | None:
        stmt = select(DemoPaymentSession).where(DemoPaymentSession.id == session_id)
        if user_id is not None:
            stmt = stmt.where(DemoPaymentSession.user_id == user_id)
        if for_update:
            stmt = stmt.with_for_update()
            return db.execute(stmt).scalar_one_or_none()
        stmt = stmt.options(
            joinedload(DemoPaymentSession.payments).joinedload(DemoPayment.account),
            joinedload(DemoPaymentSession.payments).joinedload(DemoPayment.category),
            joinedload(DemoPaymentSession.payments).joinedload(DemoPayment.events),
        )
        return db.execute(stmt).unique().scalar_one_or_none()

    def get_session_by_token_hash(
        self, db: Session, token_hash: str
    ) -> DemoPaymentSession | None:
        stmt = (
            select(DemoPaymentSession)
            .options(joinedload(DemoPaymentSession.user))
            .where(DemoPaymentSession.token_hash == token_hash)
        )
        return db.execute(stmt).scalar_one_or_none()

    def list_sessions(
        self, db: Session, user_id: uuid.UUID, limit: int = 10
    ) -> list[DemoPaymentSession]:
        stmt = (
            select(DemoPaymentSession)
            .options(
                joinedload(DemoPaymentSession.payments).joinedload(DemoPayment.account),
                joinedload(DemoPaymentSession.payments).joinedload(DemoPayment.category),
                joinedload(DemoPaymentSession.payments).joinedload(DemoPayment.events),
            )
            .where(DemoPaymentSession.user_id == user_id)
            .order_by(desc(DemoPaymentSession.created_at))
            .limit(limit)
        )
        return list(db.execute(stmt).unique().scalars().all())

    def create_payment(self, db: Session, payment: DemoPayment) -> DemoPayment:
        db.add(payment)
        db.flush()
        return payment

    def get_payment_by_id(
        self,
        db: Session,
        payment_id: uuid.UUID,
        user_id: uuid.UUID,
        for_update: bool = False,
    ) -> DemoPayment | None:
        stmt = select(DemoPayment).where(
            DemoPayment.id == payment_id,
            DemoPayment.user_id == user_id,
        )
        if for_update:
            stmt = stmt.with_for_update()
            return db.execute(stmt).scalar_one_or_none()
        stmt = stmt.options(
            joinedload(DemoPayment.account),
            joinedload(DemoPayment.category),
            joinedload(DemoPayment.events),
        )
        return db.execute(stmt).unique().scalar_one_or_none()

    def get_payment_by_idempotency(
        self, db: Session, user_id: uuid.UUID, idempotency_key: str
    ) -> DemoPayment | None:
        stmt = (
            select(DemoPayment)
            .options(
                joinedload(DemoPayment.account),
                joinedload(DemoPayment.category),
                joinedload(DemoPayment.events),
            )
            .where(
                DemoPayment.user_id == user_id,
                DemoPayment.idempotency_key == idempotency_key,
            )
        )
        return db.execute(stmt).unique().scalar_one_or_none()

    def list_payments(
        self,
        db: Session,
        user_id: uuid.UUID,
        session_id: uuid.UUID | None = None,
        limit: int = 50,
    ) -> list[DemoPayment]:
        stmt = (
            select(DemoPayment)
            .options(
                joinedload(DemoPayment.account),
                joinedload(DemoPayment.category),
                joinedload(DemoPayment.events),
            )
            .where(DemoPayment.user_id == user_id)
        )
        if session_id is not None:
            stmt = stmt.where(DemoPayment.session_id == session_id)
        stmt = stmt.order_by(desc(DemoPayment.created_at)).limit(limit)
        return list(db.execute(stmt).unique().scalars().all())

    def add_event(self, db: Session, event: DemoPaymentEvent) -> DemoPaymentEvent:
        db.add(event)
        db.flush()
        return event
