import * as RadixDialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

export interface DrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  side?: 'right' | 'left';
  children: ReactNode;
  footer?: ReactNode;
  /** Tailwind width class; defaults to a comfortable reading width. */
  widthClass?: string;
}

/** A side sheet. Same accessibility as Dialog (focus trap, Esc, labelled). */
export function Drawer({
  open,
  onOpenChange,
  title,
  description,
  side = 'right',
  children,
  footer,
  widthClass = 'w-full max-w-md',
}: DrawerProps) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-slate-950/40" />
        <RadixDialog.Content
          className={cn(
            'bg-surface border-border shadow-pop fixed top-0 z-50 flex h-full flex-col focus:outline-none',
            side === 'right' ? 'right-0 border-l' : 'left-0 border-r',
            widthClass,
          )}
        >
          <div className="border-border flex items-start justify-between gap-4 border-b px-5 py-4">
            <div className="min-w-0">
              <RadixDialog.Title className="font-display text-ink truncate text-base font-bold">
                {title}
              </RadixDialog.Title>
              {description ? (
                <RadixDialog.Description className="text-ink-muted mt-0.5 text-sm">
                  {description}
                </RadixDialog.Description>
              ) : (
                <RadixDialog.Description className="sr-only">{title}</RadixDialog.Description>
              )}
            </div>
            <RadixDialog.Close
              aria-label="Close"
              className="text-ink-subtle hover:bg-surface-sunken hover:text-ink rounded-control -m-1 p-1.5"
            >
              <X className="h-4 w-4" />
            </RadixDialog.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer ? (
            <div className="border-border flex flex-wrap justify-end gap-2 border-t px-5 py-3">
              {footer}
            </div>
          ) : null}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
