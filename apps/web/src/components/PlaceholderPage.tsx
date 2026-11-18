interface PlaceholderPageProps {
  title: string;
  phase: string;
}

/** Scaffold marker. Every route here is replaced by real screens in Phases 1–5. */
export function PlaceholderPage({ title, phase }: PlaceholderPageProps) {
  return (
    <main className="flex min-h-full items-center justify-center p-8">
      <div className="w-full max-w-md rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-surface)] p-8 text-center">
        <h1 className="text-xl font-semibold text-[var(--color-ink)]">{title}</h1>
        {phase ? (
          <p className="mt-2 text-sm text-[var(--color-ink-muted)]">
            Not implemented yet — scheduled for {phase}.
          </p>
        ) : null}
      </div>
    </main>
  );
}
