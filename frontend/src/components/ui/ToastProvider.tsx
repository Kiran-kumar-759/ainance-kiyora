import React, { createContext, useCallback, useContext, useState } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

export type ToastTone = 'success' | 'error' | 'warning' | 'info';

export interface ToastItem {
  id: string;
  tone: ToastTone;
  title: string;
  description?: string;
}

interface ToastContextValue {
  pushToast: (toast: Omit<ToastItem, 'id'>, durationMs?: number) => void;
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | undefined>(undefined);

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback(
    (toast: Omit<ToastItem, 'id'>, durationMs: number = 4200) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      setToasts((prev) => [...prev.slice(-4), { ...toast, id }]);
      if (durationMs > 0) {
        window.setTimeout(() => {
          setToasts((prev) => prev.filter((item) => item.id !== id));
        }, durationMs);
      }
    },
    []
  );

  const toneConfig: Record<ToastTone, { icon: React.ReactNode; classes: string }> = {
    success: {
      icon: <CheckCircle2 className="w-4 h-4 text-[#36D98A] shrink-0" />,
      classes: 'border-[#8BEE42]/30 bg-[#17211B]/95 text-[#F5F7F5]',
    },
    error: {
      icon: <AlertCircle className="w-4 h-4 text-[#FF7A7A] shrink-0" />,
      classes: 'border-[#FF7A7A]/35 bg-[#1a1213]/95 text-[#F5F7F5]',
    },
    warning: {
      icon: <AlertTriangle className="w-4 h-4 text-[#f5c36b] shrink-0" />,
      classes: 'border-amber-400/35 bg-[#19160e]/95 text-[#F5F7F5]',
    },
    info: {
      icon: <Info className="w-4 h-4 text-[#5B9CFF] shrink-0" />,
      classes: 'border-[#5B9CFF]/35 bg-[#121922]/95 text-[#F5F7F5]',
    },
  };

  return (
    <ToastContext.Provider value={{ pushToast, dismissToast }}>
      {children}
      <div
        aria-live="polite"
        aria-label="Notifications"
        className="fixed bottom-5 right-5 z-[60] flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0"
      >
        {toasts.map((toast) => {
          const cfg = toneConfig[toast.tone];
          return (
            <div
              key={toast.id}
              className={`pointer-events-auto flex items-start gap-2.5 rounded-xl border px-4 py-3 shadow-2xl backdrop-blur-md animate-slideUp ${cfg.classes}`}
              role="status"
            >
              <div className="mt-0.5">{cfg.icon}</div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-[#F5F7F5]">{toast.title}</p>
                {toast.description && (
                  <p className="text-[11px] text-[#A0AAA4] mt-0.5 leading-snug">{toast.description}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                aria-label="Dismiss notification"
                className="text-[#68736C] hover:text-[#F5F7F5] p-0.5 rounded transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
};

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    return {
      pushToast: () => {},
      dismissToast: () => {},
    };
  }
  return ctx;
}
