/**
 * Examination runner shell.
 *
 * Deliberately not built on the dashboard layout: separate chunk, separate
 * tokens, no animation, larger type. The real runner (question pane, palette,
 * server-synced timer, answer sync, auto-submit) lands in Phase 4.
 */
export default function ExamRunner() {
  return (
    <div className="exam-surface flex min-h-full flex-col">
      <header className="flex items-center justify-between bg-[var(--color-exam-header)] px-6 py-3 text-[var(--color-exam-header-ink)]">
        <span className="font-semibold">Examination</span>
        <span className="font-mono text-sm tabular-nums">--:--:--</span>
      </header>

      <main className="flex flex-1 items-center justify-center p-8">
        <div className="rounded-[var(--radius-card)] bg-[var(--color-exam-paper)] px-8 py-10 text-center">
          <h1 className="text-lg font-semibold">Examination interface</h1>
          <p className="mt-2 text-sm text-[var(--color-ink-muted)]">
            Not implemented yet — scheduled for Phase 4.
          </p>
        </div>
      </main>
    </div>
  );
}
