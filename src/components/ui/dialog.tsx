'use client';

import { Icon } from '@/components/ui/icon';
import * as React from 'react';
import { cn } from '@/lib/utils';

type DialogProps = {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  children: React.ReactNode;
  /** body 容器額外 className（預設 p-6 sm:p-8）；不會影響 sticky header/footer */
  className?: string;
  /** 桌機寬度上限。預設 max-w-md。常用值：max-w-md / max-w-2xl / max-w-3xl */
  maxWidth?: string;
  /** sticky footer 內容（按鈕區）。傳入時 dialog 會切割為 header / scrollable body / footer */
  footer?: React.ReactNode;
};

/**
 * 響應式 Dialog：
 *   - 桌機 (sm+)：置中 modal，最大寬度由 maxWidth 控（預設 max-w-md），最高 90vh，body 內捲動
 *   - 手機 (< sm)：full-screen sheet，body 內捲動，footer sticky 在底部
 *
 * 點背景或 ESC 關閉。footer 區塊不會被內容推下去（sticky 在 dialog 內最底）。
 */
export function Dialog({
  open,
  onClose,
  title,
  children,
  className,
  maxWidth = 'sm:max-w-md',
  footer,
}: DialogProps) {
  React.useEffect(() => {
    if (!open) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onEsc);
    // 鎖定 body 捲動，避免手機背景跟著滑
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onEsc);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;

  const titleId = 'dialog-title';

  return (
    <div
      className="fixed inset-0 z-50 flex items-stretch justify-center bg-[rgba(20,20,16,0.5)] backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        className={cn(
          // mobile: full-screen flex column
          'flex h-full w-full flex-col bg-surface text-text shadow-lg animate-in',
          // desktop: modal with rounded corners + height cap
          'sm:h-auto sm:max-h-[90vh] sm:w-full sm:rounded-lg sm:border sm:border-border',
          maxWidth,
        )}
        onClick={(e) => e.stopPropagation()}
      >
        {title && (
          <header className="flex shrink-0 items-center justify-between border-b border-border px-5 py-3.5 sm:px-6 sm:py-4">
            <h2 id={titleId} className="text-base font-bold text-text sm:text-lg">
              {title}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="關閉"
              className="-mr-1.5 flex h-11 w-11 items-center justify-center rounded-md text-text-3 transition-colors hover:bg-surface-2 hover:text-text"
            >
              <Icon name="x" size="lg" className="inline-block align-text-bottom" />
            </button>
          </header>
        )}
        <div className={cn('flex-1 overflow-y-auto p-5 sm:p-6', className)}>{children}</div>
        {footer ? (
          <footer className="shrink-0 border-t border-border bg-surface-2 px-5 py-3 sm:px-6 sm:py-4">
            {footer}
          </footer>
        ) : null}
      </div>
    </div>
  );
}
