import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cn } from '../../lib/cn';

type Variant = 'primary' | 'gradient' | 'secondary' | 'danger' | 'ghost';
type Size = 'sm' | 'md' | 'lg';

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-brand text-white shadow-sm hover:bg-brand-hover disabled:opacity-50',
  gradient:
    'bg-brand-gradient text-white shadow-sm shadow-brand/25 hover:brightness-110 disabled:opacity-50',
  secondary:
    'bg-surface text-ink border border-border shadow-sm hover:bg-surface-sunken disabled:text-ink-subtle',
  danger: 'bg-danger text-white shadow-sm hover:opacity-90 disabled:opacity-50',
  ghost: 'bg-transparent text-ink-muted hover:bg-surface-sunken hover:text-ink',
};

const SIZES: Record<Size, string> = {
  sm: 'h-8 px-3 text-sm',
  md: 'h-10 px-4 text-sm',
  lg: 'h-12 px-6 text-base',
};

const ICON_SIZES: Record<Size, string> = {
  sm: 'h-8 w-8',
  md: 'h-10 w-10',
  lg: 'h-12 w-12',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
  /** Square button with only an icon. Requires `aria-label`. */
  iconOnly?: boolean;
  children?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'primary',
    size = 'md',
    loading = false,
    icon,
    iconOnly = false,
    disabled,
    className,
    children,
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      {...rest}
      // A double-submitted login or force-submit is a real problem, so a
      // loading button is disabled rather than merely styled as busy.
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        'rounded-control inline-flex shrink-0 items-center justify-center gap-2 font-medium whitespace-nowrap transition-[background-color,filter,color,box-shadow] duration-150 disabled:cursor-not-allowed',
        VARIANTS[variant],
        iconOnly ? ICON_SIZES[size] : SIZES[size],
        className,
      )}
    >
      {loading ? <Spinner /> : icon}
      {iconOnly ? null : children}
    </button>
  );
});

function Spinner() {
  return (
    <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" aria-hidden="true">
      <circle
        className="opacity-25"
        cx="12"
        cy="12"
        r="10"
        stroke="currentColor"
        strokeWidth="4"
        fill="none"
      />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 0 1 8-8v4a4 4 0 0 0-4 4H4z" />
    </svg>
  );
}
