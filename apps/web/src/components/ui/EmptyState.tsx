import { Inbox } from 'lucide-react';
import type { ReactNode } from 'react';

export function EmptyState({
  title,
  hint,
  icon,
  action,
}: {
  title: string;
  hint?: string;
  icon?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-5 py-12 text-center">
      <div className="from-brand-subtle to-surface-sunken text-brand mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br">
        {icon ?? <Inbox className="h-6 w-6" />}
      </div>
      <p className="text-ink text-sm font-semibold">{title}</p>
      {hint ? <p className="text-ink-subtle mt-1 max-w-sm text-sm">{hint}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}
