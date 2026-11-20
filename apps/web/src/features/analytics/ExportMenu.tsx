import { useEffect, useRef, useState } from 'react';
import { EXPORT_FORMATS, EXPORT_KINDS, type ExportFormat, type ExportKind } from '@exam/shared';
import { Alert, Button, SelectField } from '../../components/ui';
import { ApiError, saveBlob } from '../../lib/api';
import { exportJobs } from '../../lib/endpoints';

const KIND_LABEL: Record<ExportKind, string> = {
  RESULTS: 'Results',
  ANALYTICS: 'Analytics summary',
  QUESTIONS: 'Question analysis',
};
const FORMAT_LABEL: Record<ExportFormat, string> = { PDF: 'PDF', XLSX: 'Excel', CSV: 'CSV' };

const POLL_MS = 700;
const GIVE_UP_MS = 5 * 60_000;

/**
 * Asks the server to build a report in the background, waits for it, then saves
 * it. A large exam takes seconds, so this shows progress instead of freezing, and
 * the page stays usable meanwhile.
 */
export function ExportMenu({
  examId,
  kinds = EXPORT_KINDS,
}: {
  examId: string;
  kinds?: readonly ExportKind[];
}) {
  const [kind, setKind] = useState<ExportKind>(kinds[0] ?? 'RESULTS');
  const [format, setFormat] = useState<ExportFormat>('PDF');
  const [state, setState] = useState<
    | { phase: 'idle' }
    | { phase: 'working'; text: string }
    | { phase: 'done'; name: string }
    | { phase: 'error'; text: string }
  >({ phase: 'idle' });
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const run = async () => {
    setState({ phase: 'working', text: 'Preparing the file…' });
    try {
      const job = await exportJobs.create({ kind, format, examId });
      const until = Date.now() + GIVE_UP_MS;
      let current = job;
      while (current.status === 'PENDING' || current.status === 'RUNNING') {
        if (!alive.current) return;
        if (Date.now() > until) throw new Error('timeout');
        await new Promise((r) => setTimeout(r, POLL_MS));
        current = await exportJobs.get(job.id);
      }
      if (current.status === 'FAILED') {
        throw new ApiError('EXPORT_FAILED', current.error ?? 'The export failed.', 500);
      }
      if (!alive.current) return;
      setState({ phase: 'working', text: 'Downloading…' });
      const { blob, fileName } = await exportJobs.download(job.id);
      const name = fileName ?? current.fileName ?? `export.${format.toLowerCase()}`;
      saveBlob(blob, name);
      if (alive.current) setState({ phase: 'done', name });
    } catch (e) {
      if (!alive.current) return;
      setState({
        phase: 'error',
        text:
          e instanceof ApiError
            ? e.message
            : e instanceof Error && e.message === 'timeout'
              ? 'The export is taking too long. Try again in a moment.'
              : 'The export could not be completed.',
      });
    }
  };

  const busy = state.phase === 'working';

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-2">
        <SelectField
          label="Report"
          value={kind}
          disabled={busy}
          onChange={(e) => setKind(e.target.value as ExportKind)}
        >
          {kinds.map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k]}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Format"
          value={format}
          disabled={busy}
          onChange={(e) => setFormat(e.target.value as ExportFormat)}
        >
          {EXPORT_FORMATS.map((f) => (
            <option key={f} value={f}>
              {FORMAT_LABEL[f]}
            </option>
          ))}
        </SelectField>
        <Button variant="secondary" loading={busy} onClick={() => void run()}>
          Export
        </Button>
      </div>
      <div aria-live="polite" className="text-sm">
        {state.phase === 'working' ? <span className="text-ink-muted">{state.text}</span> : null}
        {state.phase === 'done' ? (
          <span className="text-ink-muted">Saved {state.name}.</span>
        ) : null}
        {state.phase === 'error' ? <Alert tone="danger">{state.text}</Alert> : null}
      </div>
    </div>
  );
}
