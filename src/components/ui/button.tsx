import * as React from 'react';
import { cn } from '@/lib/utils';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
type Size = 'sm' | 'md' | 'lg';

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  /** 處理中：顯示 spinner、自動 disabled、防重複點擊 */
  loading?: boolean;
}

const variantClasses: Record<Variant, string> = {
  primary:
    'bg-brand text-brand-fg border border-brand shadow-sm hover:bg-brand-hover hover:border-brand-hover disabled:opacity-55',
  secondary:
    'bg-surface text-text border border-border-strong shadow-sm hover:bg-surface-2 hover:border-text-muted disabled:opacity-55',
  ghost:
    'bg-transparent text-text-2 border border-transparent hover:bg-surface-2 hover:text-text disabled:opacity-55',
  danger:
    'bg-danger text-brand-fg border border-danger shadow-sm hover:opacity-90 disabled:opacity-55',
};

const sizeClasses: Record<Size, string> = {
  sm: 'min-h-11 px-3 text-sm rounded-md',
  md: 'min-h-11 px-3.5 text-sm rounded-md',
  lg: 'min-h-12 px-4 text-sm rounded-md',
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'primary', size = 'md', style, loading, disabled, children, ...props }, ref) => (
    <button
      ref={ref}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 font-medium leading-none transition-colors duration-150 disabled:cursor-not-allowed whitespace-nowrap select-none',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--brand-ring)]',
        sizeClasses[size],
        variantClasses[variant],
        className,
      )}
      style={style}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading && (
        <span
          className="inline-block h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent"
          aria-hidden="true"
        />
      )}
      {children}
    </button>
  ),
);
Button.displayName = 'Button';
