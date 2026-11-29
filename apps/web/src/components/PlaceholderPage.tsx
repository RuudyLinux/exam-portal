import { Compass } from 'lucide-react';

interface PlaceholderPageProps {
  title: string;
  phase: string;
}

/**
 * Not-found and not-yet-built screens. Deliberately names no portal and links
 * to none: a visitor who mistypes a URL is not shown another role's entrance.
 */
export function PlaceholderPage({ title, phase }: PlaceholderPageProps) {
  return (
    <main className="bg-surface-muted flex min-h-full items-center justify-center p-8">
      <div className="rounded-card border-border bg-surface shadow-card w-full max-w-md border p-10 text-center">
        <span className="bg-brand-gradient mx-auto mb-5 inline-flex h-14 w-14 items-center justify-center rounded-2xl text-white shadow-lg">
          <Compass className="h-7 w-7" aria-hidden="true" />
        </span>
        <h1 className="text-ink text-2xl font-extrabold tracking-tight">{title}</h1>
        <p className="text-ink-muted mt-2 text-sm">
          {phase
            ? `Not implemented yet — scheduled for ${phase}.`
            : 'Check the address, or use your browser’s back button.'}
        </p>
      </div>
    </main>
  );
}
