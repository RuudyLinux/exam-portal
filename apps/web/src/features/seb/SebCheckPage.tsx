import { ShieldCheck } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { seb, type SebProbe } from '../../lib/endpoints';

const MESSAGES: Record<SebProbe['verdict'], { title: string; body: string; ok: boolean }> = {
  OK: {
    title: 'Safe Exam Browser verified',
    body: 'This computer satisfies the keys set for this exam. Nothing more to do here.',
    ok: true,
  },
  MISSING_HEADERS: {
    title: 'No Safe Exam Browser signal received',
    body: 'This page was not opened in Safe Exam Browser using the exam’s settings file, or the file has “send Browser Exam Key” switched off.',
    ok: false,
  },
  KEY_MISMATCH: {
    title: 'Safe Exam Browser did not match',
    body: 'The signal arrived but does not match this exam’s keys. The settings file may have been edited or regenerated, or the key entered for the exam belongs to a different file. Compare the address below with the one in the address bar: a proxy that changes the host or port changes the signal.',
    ok: false,
  },
  NOT_CONFIGURED: {
    title: 'This exam has no key yet',
    body: 'Tell the administrator. Until a key is entered, no student can start this exam in Safe Exam Browser.',
    ok: false,
  },
};

/**
 * Public on purpose: the technician opens it inside SEB on a lab machine, before
 * anyone has signed in. It shows only whether the signal matched, never a key.
 */
export function SebCheckPage() {
  const { examId } = useParams<{ examId: string }>();
  const q = useQuery({
    queryKey: ['seb-probe', examId],
    // A failed check is a result to show, not an exception to bubble.
    queryFn: async (): Promise<SebProbe | null> => {
      try {
        return await seb.probe(examId!);
      } catch {
        return null;
      }
    },
    retry: false,
  });

  return (
    <div className="bg-surface-muted flex min-h-full items-center justify-center p-6">
      <div className="rounded-card border-border bg-surface shadow-card w-full max-w-lg border p-8">
        <span className="bg-brand-subtle text-brand mb-4 inline-flex h-11 w-11 items-center justify-center rounded-xl">
          <ShieldCheck className="h-6 w-6" aria-hidden="true" />
        </span>
        <h1 className="text-ink text-2xl font-extrabold tracking-tight">Safe Exam Browser check</h1>
        {q.isLoading ? (
          <p className="text-ink-muted mt-4 text-sm">Checking…</p>
        ) : !q.data ? (
          <p role="alert" className="text-danger mt-4 text-sm">
            Could not check this exam. The exam number may be wrong, or the server cannot be
            reached.
          </p>
        ) : (
          <Result probe={q.data} />
        )}
      </div>
    </div>
  );
}

function Result({ probe }: { probe: SebProbe }) {
  const m = MESSAGES[probe.verdict];
  return (
    <div className="mt-4 flex flex-col gap-3">
      <p
        role="status"
        className={`rounded-control px-4 py-3 text-base font-semibold ${m.ok ? 'bg-success-subtle text-success' : 'bg-danger-subtle text-danger'}`}
      >
        {m.title}
      </p>
      <p className="text-ink text-sm">{m.body}</p>
      {!probe.sebRequired ? (
        <p className="text-ink-muted text-sm">
          Note: this exam does not currently require Safe Exam Browser.
        </p>
      ) : null}
      {probe.via ? (
        <p className="text-ink-muted text-sm">
          Verified using the {probe.via === 'configKey' ? 'Config Key' : 'Browser Exam Key'}.
        </p>
      ) : null}
      <div>
        <p className="text-ink-subtle text-xs uppercase">Address the server saw</p>
        <p className="text-ink font-mono text-xs break-all">{probe.urlSeen}</p>
      </div>
    </div>
  );
}
