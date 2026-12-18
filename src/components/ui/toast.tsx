'use client';

import { createContext, useCallback, useContext, useRef, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { cn } from '@/lib/utils';

type ToastTone = 'success' | 'error' | 'info';
type Toast = {
  id: string;
  tone: ToastTone;
  message: string;
};

type ToastContextValue = {
  push: (msg: string, tone?: ToastTone) => void;
  success: (msg: string) => void;
  error: (msg: string) => void;
  info: (msg: string) => void;
};

const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    // 沒掛 Provider 時 fallback 不阻斷使用者操作
    return {
      push: (msg) => console.log('[toast]', msg),
      success: (msg) => console.log('[toast.success]', msg),
      error: (msg) => console.error('[toast.error]', msg),
      info: (msg) => console.log('[toast.info]', msg),
    };
  }
  return ctx;
}

const toneClass: Record<ToastTone, { box: string; iconColor: string; icon: 'check' | 'alert' | 'bell' }> = {
  success: {
    box: 'border-l-4 border-l-success bg-surface text-text border border-border',
    iconColor: 'text-success',
    icon: 'check',
  },
  error: {
    box: 'border-l-4 border-l-danger bg-surface text-text border border-border',
    iconColor: 'text-danger',
    icon: 'alert',
  },
  info: {
    box: 'border-l-4 border-l-info bg-surface text-text border border-border',
    iconColor: 'text-info',
    icon: 'bell',
  },
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
  }, []);

  const push = useCallback(
    (message: string, tone: ToastTone = 'info') => {
      const id = crypto.randomUUID();
      setToasts((prev) => [...prev, { id, tone, message }]);
      const timer = setTimeout(() => dismiss(id), 3500);
      timersRef.current.set(id, timer);
    },
    [dismiss],
  );

  const value: ToastContextValue = {
    push,
    success: (m) => push(m, 'success'),
    error: (m) => push(m, 'error'),
    info: (m) => push(m, 'info'),
  };

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="true"
        className="pointer-events-none fixed right-4 top-20 z-50 flex flex-col gap-2 sm:right-6"
      >
        {toasts.map((t) => {
          const style = toneClass[t.tone];
          return (
            <div
              key={t.id}
              role="status"
              className={cn(
                'pointer-events-auto flex min-w-[260px] max-w-sm items-center gap-2.5 rounded-md px-4 py-3 text-sm font-medium shadow-lg animate-toast',
                style.box,
              )}
            >
              <Icon name={style.icon} size="sm" className={cn('shrink-0', style.iconColor)} />
              <span className="flex-1">{t.message}</span>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                aria-label="關閉通知"
                className="-mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded text-text-3 transition-colors hover:bg-surface-2 hover:text-text"
              >
                <Icon name="x" size="sm" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}
