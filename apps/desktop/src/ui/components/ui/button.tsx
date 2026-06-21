import { cva, type VariantProps } from 'class-variance-authority';
import { forwardRef, type ButtonHTMLAttributes } from 'react';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 rounded-md font-medium text-sm transition-all duration-150 disabled:opacity-50 disabled:cursor-not-allowed titlebar-no-drag',
  {
    variants: {
      variant: {
        primary: 'bg-trove-blue text-white hover:bg-blue-500 active:bg-blue-600',
        secondary:
          'bg-bg-surface text-fg-primary border border-border-default hover:bg-bg-overlay',
        ghost: 'text-fg-secondary hover:text-fg-primary hover:bg-bg-highlight',
        danger: 'bg-trove-red text-white hover:bg-red-600',
        accept: 'bg-trove-green text-white hover:bg-green-500 font-semibold',
        reject:
          'bg-bg-overlay text-fg-secondary border border-border-default hover:bg-bg-highlight',
      },
      size: {
        xs: 'px-2 py-1 text-xs h-6',
        sm: 'px-3 py-1.5 h-7',
        md: 'px-4 py-2 h-8',
        lg: 'px-5 py-2.5 h-10 text-base',
        icon: 'p-1.5 h-7 w-7',
      },
    },
    defaultVariants: { variant: 'secondary', size: 'sm' },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => (
    <button ref={ref} className={buttonVariants({ variant, size, className })} {...props} />
  ),
);
Button.displayName = 'Button';
