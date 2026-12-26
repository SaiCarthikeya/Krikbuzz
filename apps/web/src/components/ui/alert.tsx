import type { HTMLAttributes } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/utils';

const alertVariants = cva(
  'flex items-start justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs',
  {
    variants: {
      variant: {
        default: 'border-border bg-muted/60 text-foreground',
        success: 'border-primary/30 bg-primary/10 text-primary',
        warning: 'border-amber-500/35 bg-amber-500/12 text-amber-900 dark:text-amber-200',
        destructive: 'border-rose-500/35 bg-rose-500/12 text-rose-800 dark:text-rose-200',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

export interface AlertProps
  extends HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof alertVariants> {}

export function Alert({ className, variant, ...props }: AlertProps) {
  return <div className={cn(alertVariants({ variant }), className)} {...props} />;
}
