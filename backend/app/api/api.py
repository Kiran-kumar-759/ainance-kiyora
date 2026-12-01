from fastapi import APIRouter, Depends

from app.api.deps import require_unlocked_session
from app.api.routes import (
    analytics,
    assistant,
    auth,
    bills,
    documents,
    email,
    forecasting,
    imports,
    integrations,
    intelligence,
    loans,
    notifications,
    onboarding,
    pin,
    reports,
    subscriptions,
    system,
    upi_simulator,
    users,
)
from app.api.routes.banking import connections
from app.api.routes.finance import (
    accounts,
    categories,
    dashboard,
    transactions,
    transfers,
)

_UNLOCKED_DEPS = [Depends(require_unlocked_session)]

api_router = APIRouter()
api_router.include_router(auth.router)
api_router.include_router(pin.router)
api_router.include_router(users.router)
api_router.include_router(onboarding.router)
api_router.include_router(system.router)

# Phase 2+ Finance, Banking & Protected Data routes (server-enforced PIN unlock guard)
api_router.include_router(accounts.router, dependencies=_UNLOCKED_DEPS)
api_router.include_router(categories.router, dependencies=_UNLOCKED_DEPS)
api_router.include_router(transactions.router, dependencies=_UNLOCKED_DEPS)
api_router.include_router(transfers.router, dependencies=_UNLOCKED_DEPS)
api_router.include_router(dashboard.router, dependencies=_UNLOCKED_DEPS)
api_router.include_router(connections.router, dependencies=_UNLOCKED_DEPS)
api_router.include_router(imports.router, dependencies=_UNLOCKED_DEPS)
api_router.include_router(analytics.router, dependencies=_UNLOCKED_DEPS)
api_router.include_router(reports.router, dependencies=_UNLOCKED_DEPS)
api_router.include_router(bills.router, dependencies=_UNLOCKED_DEPS)
api_router.include_router(notifications.router, dependencies=_UNLOCKED_DEPS)
api_router.include_router(subscriptions.router, dependencies=_UNLOCKED_DEPS)
api_router.include_router(loans.router, dependencies=_UNLOCKED_DEPS)
api_router.include_router(documents.router, dependencies=_UNLOCKED_DEPS)
api_router.include_router(email.router, dependencies=_UNLOCKED_DEPS)
api_router.include_router(intelligence.router, dependencies=_UNLOCKED_DEPS)
api_router.include_router(forecasting.router, dependencies=_UNLOCKED_DEPS)
api_router.include_router(assistant.router, dependencies=_UNLOCKED_DEPS)
api_router.include_router(integrations.router, dependencies=_UNLOCKED_DEPS)
api_router.include_router(upi_simulator.router)
