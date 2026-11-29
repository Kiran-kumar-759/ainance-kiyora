from app.db.base import Base
from app.models.assistant import (
    AiConversation,
    AiMessage,
    DocumentRagChunk,
    UserAiPreference,
)
from app.models.auth import (
    EmailVerificationToken,
    PasswordResetToken,
    UserPreference,
    UserSession,
)
from app.models.bills import (
    Bill,
    BillDocument,
    BillPayment,
    BillRecurrenceSchedule,
    BillReminder,
    Notification,
)
from app.models.documents import (
    DocumentExtraction,
    DocumentLink,
    DocumentProcessingJob,
    DocumentReviewEvent,
    FinancialDocument,
)
from app.models.email_ingestion import (
    EmailAttachmentRecord,
    EmailConnection,
    EmailDocumentCandidate,
    EmailMessageRecord,
    EmailSyncHistory,
)
from app.models.finance import (
    BankingConnection,
    BankingSyncRun,
    FinancialAccount,
    FinancialCategory,
    FinancialTransaction,
    FinancialTransfer,
    LedgerEntry,
    LedgerJournal,
)
from app.models.forecasting import (
    FinancialForecast,
    ForecastEvaluation,
    ForecastExplanation,
    ForecastScenario,
    ForecastValue,
)
from app.models.imports import ImportBatch, ImportMappingProfile, ImportRow
from app.models.intelligence import (
    AiModelMetadata,
    AiProcessingJob,
    CategorizationFeedback,
    FinancialInsight,
    MerchantAlias,
    MerchantCategoryMapping,
    MerchantIdentity,
    RecurringPaymentCandidate,
    SpendingAnomaly,
    TransactionCategorization,
)
from app.models.loans import (
    Loan,
    LoanInstallment,
    LoanInterestRateHistory,
    LoanPayment,
)
from app.models.onboarding import UserOnboardingState
from app.models.subscriptions import (
    Subscription,
    SubscriptionCandidateDecision,
    SubscriptionPayment,
    SubscriptionPriceHistory,
)
from app.models.system import SystemSetting
from app.models.upi_simulator import (
    DemoPayment,
    DemoPaymentEvent,
    DemoPaymentSession,
)
from app.models.user import User

__all__ = [
    "Base",
    "SystemSetting",
    "User",
    "UserOnboardingState",
    "UserSession",
    "EmailVerificationToken",
    "PasswordResetToken",
    "UserPreference",
    "FinancialAccount",
    "FinancialCategory",
    "FinancialTransaction",
    "FinancialTransfer",
    "LedgerJournal",
    "LedgerEntry",
    "BankingConnection",
    "BankingSyncRun",
    "ImportBatch",
    "ImportRow",
    "ImportMappingProfile",
    "Bill",
    "BillRecurrenceSchedule",
    "BillPayment",
    "BillReminder",
    "BillDocument",
    "Notification",
    "Subscription",
    "SubscriptionPriceHistory",
    "SubscriptionPayment",
    "SubscriptionCandidateDecision",
    "Loan",
    "LoanInstallment",
    "LoanInterestRateHistory",
    "LoanPayment",
    "FinancialDocument",
    "DocumentProcessingJob",
    "DocumentExtraction",
    "DocumentReviewEvent",
    "DocumentLink",
    "EmailConnection",
    "EmailSyncHistory",
    "EmailMessageRecord",
    "EmailAttachmentRecord",
    "EmailDocumentCandidate",
    "MerchantIdentity",
    "MerchantAlias",
    "MerchantCategoryMapping",
    "TransactionCategorization",
    "CategorizationFeedback",
    "AiModelMetadata",
    "RecurringPaymentCandidate",
    "SpendingAnomaly",
    "FinancialInsight",
    "AiProcessingJob",
    "FinancialForecast",
    "ForecastValue",
    "ForecastExplanation",
    "ForecastScenario",
    "ForecastEvaluation",
    "UserAiPreference",
    "AiConversation",
    "AiMessage",
    "DocumentRagChunk",
    "DemoPaymentSession",
    "DemoPayment",
    "DemoPaymentEvent",
]
