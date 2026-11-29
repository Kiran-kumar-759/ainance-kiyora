import React from 'react';

interface BadgeProps {
  children: React.ReactNode;
  variant?: 'success' | 'warning' | 'danger' | 'neutral' | 'info' | 'violet';
  className?: string;
}

const variantClasses: Record<NonNullable<BadgeProps['variant']>, string> = {
  success: 'bg-emerald-500/15 text-[#36D98A] border-emerald-500/30',
  warning: 'bg-amber-400/15 text-[#f5c36b] border-amber-400/30',
  danger: 'bg-rose-500/15 text-[#FF7A7A] border-rose-500/30',
  neutral: 'bg-white/[0.07] text-[#A0AAA4] border-white/[0.1]',
  info: 'bg-[#8BEE42]/15 text-[#8BEE42] border-[#8BEE42]/30',
  violet: 'bg-[#A78BFA]/15 text-[#A78BFA] border-[#A78BFA]/30',
};

export const Badge: React.FC<BadgeProps> = ({
  children,
  variant = 'neutral',
  className = '',
}) => {
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border ${variantClasses[variant]} ${className}`}
    >
      {children}
    </span>
  );
};
