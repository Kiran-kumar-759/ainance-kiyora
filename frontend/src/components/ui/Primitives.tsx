import React from 'react';
import { AlertTriangle, Loader2, RefreshCw, Sparkles, X } from 'lucide-react';

export const FinSightLogoMark: React.FC<{ size?: number; className?: string }> = ({
  size = 28,
  className = '',
}) => (
  <svg
    viewBox="0 0 32 32"
    width={size}
    height={size}
    className={`shrink-0 block ${className}`}
    aria-hidden="true"
  >
    <defs>
      <linearGradient id="fs-brand-grad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#D4FA45" />
        <stop offset="1" stopColor="#22C55E" />
      </linearGradient>
    </defs>
    <rect width="32" height="32" rx="9" fill="url(#fs-brand-grad)" />
    <g fill="#061008">
      <rect x="7" y="17" width="4" height="8" rx="1.2" />
      <rect x="13" y="13" width="4" height="12" rx="1.2" />
      <rect x="19" y="9" width="4" height="16" rx="1.2" />
      <path d="M25.5 4.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z" />
    </g>
  </svg>
);

export const OrbBadge: React.FC<{ size?: number; label?: string }> = ({
  size = 40,
  label = 'FinSight AI',
}) => (
  <span
    className="fs-orb"
    style={{ ['--orb-size' as string]: `${size}px` }}
    role="img"
    aria-label={label}
  >
    <i />
    <Sparkles className="relative z-10 w-[42%] h-[42%] text-[#8BEE42]" aria-hidden="true" />
  </span>
);

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger' | 'indigo';
  size?: 'xs' | 'sm' | 'md' | 'lg';
  loading?: boolean;
  icon?: React.ReactNode;
}

const BUTTON_VARIANTS: Record<NonNullable<ButtonProps['variant']>, string> = {
  primary: 'fs-btn-lime focus-visible:ring-[#8BEE42]',
  indigo:
    'bg-gradient-to-r from-[#8BEE42] to-[#36D98A] text-[#06130a] font-semibold hover:brightness-105 border border-transparent focus-visible:ring-[#8BEE42]',
  secondary:
    'bg-[#17211B] hover:bg-[#1f2c24] text-[#F5F7F5] border border-white/[0.1] focus-visible:ring-[#8BEE42]',
  outline:
    'bg-[#111916] hover:bg-[#17211B] text-[#F5F7F5] border border-white/[0.1] hover:border-[#8BEE42]/30 focus-visible:ring-[#8BEE42]',
  ghost:
    'bg-transparent hover:bg-white/[0.06] text-[#A0AAA4] hover:text-[#F5F7F5] border border-transparent focus-visible:ring-[#8BEE42]',
  danger:
    'bg-[#FF7A7A]/15 hover:bg-[#FF7A7A]/25 text-[#ffb4b4] border border-[#FF7A7A]/40 focus-visible:ring-[#FF7A7A]',
};

const BUTTON_SIZES: Record<NonNullable<ButtonProps['size']>, string> = {
  xs: 'px-2.5 py-1 text-[11px] rounded-lg gap-1',
  sm: 'px-3 py-1.5 text-xs rounded-[10px] gap-1.5',
  md: 'px-4 py-2 text-sm rounded-[10px] gap-2',
  lg: 'px-5 py-2.5 text-sm rounded-xl gap-2',
};

export const Button: React.FC<ButtonProps> = ({
  variant = 'primary',
  size = 'md',
  loading = false,
  icon,
  children,
  className = '',
  disabled,
  ...rest
}) => (
  <button
    disabled={disabled || loading}
    className={`inline-flex items-center justify-center font-medium transition-all duration-150 focus:outline-none focus-visible:ring-2 disabled:opacity-50 disabled:cursor-not-allowed ${BUTTON_VARIANTS[variant]} ${BUTTON_SIZES[size]} ${className}`}
    {...rest}
  >
    {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" /> : icon}
    {children}
  </button>
);

export const PageHeader: React.FC<{
  title: string;
  subtitle?: string;
  badge?: React.ReactNode;
  actions?: React.ReactNode;
}> = ({ title, subtitle, badge, actions }) => (
  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-1">
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2.5">
        <h2 className="text-xl sm:text-2xl font-medium tracking-tight text-[#F5F7F5]">{title}</h2>
        {badge}
      </div>
      {subtitle && <p className="text-xs sm:text-sm text-[#A0AAA4] leading-relaxed">{subtitle}</p>}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2.5 shrink-0">{actions}</div>}
  </div>
);

export const MetricCard: React.FC<{
  label: string;
  value: React.ReactNode;
  helper?: React.ReactNode;
  icon?: React.ReactNode;
  tone?: 'default' | 'indigo' | 'emerald' | 'amber' | 'rose' | 'violet';
  highlight?: boolean;
}> = ({ label, value, helper, icon, tone = 'default', highlight = false }) => {
  const toneStyles: Record<NonNullable<typeof tone>, string> = {
    default: 'fs-panel',
    indigo: 'fs-panel border-[#5B9CFF]/25',
    emerald: 'fs-panel border-[#36D98A]/25',
    amber: 'fs-panel border-amber-400/25',
    rose: 'fs-panel border-[#FF7A7A]/25',
    violet: 'fs-panel border-[#A78BFA]/25',
  };

  return (
    <div className={`p-4 sm:p-5 ${highlight ? 'fs-gl' : toneStyles[tone]}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wider text-[#A0AAA4]">{label}</p>
          <p className="mt-1.5 text-xl sm:text-2xl font-medium tracking-tight text-[#F5F7F5] tabular-nums truncate">
            {value}
          </p>
        </div>
        {icon && (
          <div className="p-2 rounded-lg bg-[#17211B] border border-white/[0.08] text-[#8BEE42] shrink-0">
            {icon}
          </div>
        )}
      </div>
      {helper && <div className="mt-2.5 text-xs text-[#68736C]">{helper}</div>}
    </div>
  );
};

export const Skeleton: React.FC<{ className?: string }> = ({ className = 'h-4 w-full' }) => (
  <div className={`rounded-md skeleton-shimmer ${className}`} aria-hidden="true" />
);

export const SkeletonCard: React.FC<{ rows?: number }> = ({ rows = 3 }) => (
  <div className="fs-panel p-5 space-y-3" aria-hidden="true">
    <div className="flex items-center justify-between">
      <Skeleton className="h-4 w-32" />
      <Skeleton className="h-6 w-16 rounded-full" />
    </div>
    {Array.from({ length: rows }).map((_, i) => (
      <Skeleton key={i} className={`h-3.5 ${i === rows - 1 ? 'w-2/3' : 'w-full'}`} />
    ))}
  </div>
);

export const EmptyState: React.FC<{
  icon?: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ icon, title, description, action }) => (
  <div className="rounded-2xl border border-dashed border-white/[0.14] bg-[#111916] px-6 py-10 text-center">
    {icon && (
      <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-[#8BEE42]/10 text-[#8BEE42] border border-[#8BEE42]/25">
        {icon}
      </div>
    )}
    <h3 className="text-sm font-semibold text-[#F5F7F5]">{title}</h3>
    <p className="mx-auto mt-1 max-w-md text-xs text-[#68736C] leading-relaxed">{description}</p>
    {action && <div className="mt-4 flex justify-center">{action}</div>}
  </div>
);

export const ErrorBanner: React.FC<{
  title?: string;
  message: string;
  onRetry?: () => void;
  onDismiss?: () => void;
}> = ({ title = 'Unable to complete request', message, onRetry, onDismiss }) => (
  <div
    role="alert"
    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[#FF7A7A]/35 bg-[#FF7A7A]/10 px-4 py-3 text-[#F5F7F5]"
  >
    <div className="flex items-start gap-2.5">
      <AlertTriangle className="w-4 h-4 text-[#FF7A7A] shrink-0 mt-0.5" />
      <div className="text-xs">
        <p className="font-semibold text-[#ffb4b4]">{title}</p>
        <p className="text-[#A0AAA4] mt-0.5">{message}</p>
      </div>
    </div>
    <div className="flex items-center gap-2 shrink-0">
      {onRetry && (
        <Button variant="outline" size="xs" onClick={onRetry} icon={<RefreshCw className="w-3 h-3" />}>
          Retry
        </Button>
      )}
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss error"
          className="text-[#A0AAA4] hover:text-[#F5F7F5] p-1 rounded"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  </div>
);

export const Modal: React.FC<{
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  maxWidthClass?: string;
}> = ({ open, onClose, title, subtitle, children, maxWidthClass = 'max-w-lg' }) => {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs animate-fadeIn"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className={`w-full ${maxWidthClass} rounded-2xl border border-[#8BEE42]/25 bg-[#111916] shadow-2xl overflow-hidden animate-slideUp`}
      >
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-white/[0.08] bg-[#0D1210]">
          <div>
            <h3 className="text-base font-medium text-[#F5F7F5]">{title}</h3>
            {subtitle && <p className="text-xs text-[#68736C] mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1 text-[#68736C] hover:bg-white/[0.08] hover:text-[#F5F7F5] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 max-h-[82vh] overflow-y-auto text-[#F5F7F5]">{children}</div>
      </div>
    </div>
  );
};

export const ConfirmDialog: React.FC<{
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  tone?: 'danger' | 'warning';
  loading?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}> = ({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  tone = 'danger',
  loading = false,
  onCancel,
  onConfirm,
}) => {
  if (!open) return null;
  const isDanger = tone === 'danger';
  return (
    <div
      className="fixed inset-0 z-[105] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fadeIn"
      role="alertdialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="w-full max-w-md rounded-2xl border border-white/[0.12] bg-[#111916] shadow-2xl overflow-hidden animate-slideUp">
        <div className="p-5 flex items-start gap-3.5">
          <div
            className={`w-10 h-10 rounded-xl grid place-items-center shrink-0 border ${
              isDanger
                ? 'bg-[#FF7A7A]/12 border-[#FF7A7A]/35 text-[#FF7A7A]'
                : 'bg-amber-400/12 border-amber-400/35 text-[#f5c36b]'
            }`}
          >
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-medium text-[#F5F7F5]">{title}</h3>
            <p className="text-xs text-[#A0AAA4] mt-1.5 leading-relaxed">{description}</p>
          </div>
        </div>
        <div className="px-5 py-3.5 bg-[#0D1210] border-t border-white/[0.08] flex justify-end gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onCancel} disabled={loading}>
            Cancel
          </Button>
          <Button
            type="button"
            variant={isDanger ? 'danger' : 'primary'}
            size="sm"
            loading={loading}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
};
