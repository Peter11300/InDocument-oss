'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';
import { ReadingSettings } from './reading-settings';
import { useTheme } from '@/components/theme-provider';

interface TopBarProps {
  title: React.ReactNode;
  sub?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}

export function TopBar({ title, sub, action, className }: TopBarProps) {
  const { fontScale } = useTheme();
  const [tweaksOpen, setTweaksOpen] = React.useState(false);
  const popoverRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!tweaksOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setTweaksOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTweaksOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [tweaksOpen]);

  return (
    <header
      className={cn(
        'md:sticky top-0 z-10 flex min-h-[68px] flex-wrap items-center justify-between gap-3 border-b border-border bg-surface px-4 py-2 sm:px-6',
        className,
      )}
    >
      <div className="flex min-w-0 flex-col sm:flex-row flex-wrap sm:items-center gap-x-2.5 gap-y-0.5">
        <h1 className="text-xl font-bold text-text sm:text-2xl">
          {title}
        </h1>
        {sub ? (
          <>
            <span className="hidden sm:inline text-border-strong" aria-hidden="true">
              /
            </span>
            <span className="text-xs sm:text-sm text-text-3">{sub}</span>
          </>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div ref={popoverRef} className="hidden md:block lg:relative">
          <button
            type="button"
            onClick={() => setTweaksOpen((v) => !v)}
            className={cn(
              'flex min-h-11 items-center gap-2 rounded-md border border-border-strong px-3 text-sm font-medium transition-colors',
              tweaksOpen
                ? 'border-border-strong bg-surface-2 text-text'
                : 'bg-surface text-text-2 hover:bg-surface-2 hover:text-text',
            )}
            title="外觀與字級設定"
            aria-label="字級與外觀"
            aria-expanded={tweaksOpen}
          >
            <span>字級與外觀</span>
            {fontScale !== 1 && (
              <span className="num text-xs text-text-3">{Math.round(fontScale * 100)}%</span>
            )}
          </button>

          {tweaksOpen && (
            <div
              className="absolute right-6 top-full lg:right-0 z-30 mt-2 max-h-[75dvh] w-72 overflow-y-auto p-4 rounded-lg border border-border bg-surface shadow-lg animate-in"
              role="dialog"
              aria-label="外觀調整"
            >
              <ReadingSettings />
            </div>
          )}
        </div>
        {action}
      </div>
    </header>
  );
}
