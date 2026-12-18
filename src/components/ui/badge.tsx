import * as React from 'react';
import { cn } from '@/lib/utils';

type Tone = 'danger' | 'warning' | 'success' | 'info' | 'neutral' | 'brand';

const toneClass: Record<Tone, string> = {
  danger: 'bg-danger-soft text-danger border-danger-border',
  warning: 'bg-warning-soft text-warning border-warning-border',
  success: 'bg-success-soft text-success border-success-border',
  info: 'bg-info-soft text-info border-info-border',
  neutral: 'bg-surface-2 text-text-2 border-border',
  brand: 'bg-brand-soft text-brand-soft-text border-border-strong',
};

interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: Tone;
}

export function Badge({ tone = 'neutral', className, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap rounded border px-2 py-0.5 text-xs font-medium leading-snug',
        toneClass[tone],
        className,
      )}
      {...props}
    />
  );
}
