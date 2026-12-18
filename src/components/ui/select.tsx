import * as React from 'react';
import { cn } from '@/lib/utils';

export type SelectProps = React.SelectHTMLAttributes<HTMLSelectElement>;

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ className, children, ...props }, ref) => (
    <select
      ref={ref}
      className={cn(
        'flex min-h-11 w-full rounded-md border border-border-strong bg-surface px-3 py-1.5 text-sm text-text transition-colors',
        'focus:outline-none focus:border-text focus:ring-2 focus:ring-[color:var(--brand-ring)]',
        'disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-text-3',
        className,
      )}
      {...props}
    >
      {children}
    </select>
  ),
);
Select.displayName = 'Select';
