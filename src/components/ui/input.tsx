import * as React from 'react';
import { cn } from '@/lib/utils';

export type InputProps = React.InputHTMLAttributes<HTMLInputElement>;

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type = 'text', ...props }, ref) => (
    <input
      ref={ref}
      type={type}
      className={cn(
        'flex min-h-11 w-full rounded-md border border-border-strong bg-surface px-3 py-1.5 text-sm text-text transition-colors',
        'placeholder:text-text-muted',
        'focus:outline-none focus:border-text focus:ring-2 focus:ring-[color:var(--brand-ring)]',
        'disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-text-3',
        className,
      )}
      {...props}
    />
  ),
);
Input.displayName = 'Input';
