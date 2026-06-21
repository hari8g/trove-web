import { cva, type VariantProps } from 'class-variance-authority';
import type { HTMLAttributes } from 'react';

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium',
  {
    variants: {
      variant: {
        read: 'bg-blue-500/10 text-tool-read border border-blue-500/20',
        edit: 'bg-green-500/10 text-tool-edit border border-green-500/20',
        search: 'bg-purple-500/10 text-tool-search border border-purple-500/20',
        run: 'bg-amber-500/10 text-tool-run border border-amber-500/20',
        delete: 'bg-red-500/10 text-tool-delete border border-red-500/20',
        neutral: 'bg-bg-overlay text-fg-secondary border border-border-subtle',
      },
    },
    defaultVariants: { variant: 'neutral' },
  },
);

export function Badge({
  variant,
  children,
  className,
  ...props
}: HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return (
    <span className={badgeVariants({ variant, className })} {...props}>
      {children}
    </span>
  );
}
