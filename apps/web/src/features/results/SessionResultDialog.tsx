import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Alert, Badge, Button, Card, CardHeader, TextField } from '../../components/ui';
import { ApiError } from '../../lib/api';
import { results, type ResultRow } from '../../lib/endpoints';
import { ReviewList } from './ReviewList';

const errText = (e: unknown): string | null =>
  e instanceof ApiError ? e.message : e ? 'Something went wrong.' : null;

/** One student's result for staff: breakdown, every answer, history, and (Admin) a manual adjustment. */
export function SessionResultDialog({
  row,
  canAdjust,
  onClose,
  onChanged,
}: {
  row: ResultRow;
  canAdjust: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const detail = useQuery({
    queryKey: ['result-detail', row.sessionId],
    queryFn: () => results.session(row.sessionId),
  });
  const [marks, setMarks] = useState('');
  const [reason, setReason] = useState('');

  const adjust = useMutation({
    mutationFn: () => results.adjust(row.sessionId, Number(marks), reason),
    onSuccess: () => {
      setMarks('');
      setReason('');
      void detail.refetch();
      onChanged();
    },
  });

  const d = detail.data;
  const valid = marks.trim() !== '' && Number.isFinite(Number(marks)) && reason.trim().length >= 10;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Result for ${row.student.user.fullName}`}
        className="rounded-card bg-surface flex max-h-[92vh] w-full max-w-4xl flex-col"
      >
        <header className="border-border flex items-center justify-between border-b px-5 py-3.5">
          <div>
            <h2 className="text-ink text-sm font-semibold">{row.student.user.fullName}</h2>
            <p className="text-ink-subtle text-xs">
              {row.student.studentCode} · attempt {row.session.attemptNo}
              {d ? ` · scored by evaluator ${d.evaluatorVersion}, revision ${d.revision}` : ''}
            </p>
          </div>
          <Button variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
        </header>

        <div className="flex-1 overflow-y-auto">
          {!d ? (
            <p className="text-ink-muted p-6 text-sm">Loading…</p>
          ) : (
            <div className="flex flex-col gap-5 p-5">
              <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-5">
                {[
                  ['Marks', `${d.marksObtained} / ${d.maxMarks}`],
                  ['Percentage', `${d.percentage}%`],
                  ['Rank', d.rank ?? '—'],
                  ['Percentile', d.percentile ?? '—'],
                  [
                    'Time taken',
                    d.timeTakenSec === null ? '—' : `${Math.round(d.timeTakenSec / 60)} min`,
                  ],
                ].map(([k, v]) => (
                  <div key={String(k)}>
                    <dt className="text-ink-subtle text-xs uppercase">{k}</dt>
                    <dd className="text-ink text-lg font-semibold tabular-nums">{v}</dd>
                  </div>
                ))}
              </dl>

              <Card>
                <CardHeader title="By subject" />
                <ul className="divide-border divide-y text-sm">
                  {d.breakdown.map((b) => (
                    <li key={b.subject.code} className="flex justify-between px-5 py-2.5">
                      <span>{b.subject.name}</span>
                      <span className="text-ink-muted tabular-nums">
                        {b.marksObtained} / {b.maxMarks} · {b.correctCount} right,{' '}
                        {b.incorrectCount} wrong, {b.unansweredCount} blank
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>

              {canAdjust ? (
                <Card>
                  <CardHeader title="Adjust marks" />
                  <div className="flex flex-col gap-3 p-5">
                    {d.adjustmentMarks !== 0 ? (
                      <Alert tone="info">
                        Already adjusted by {d.adjustmentMarks > 0 ? '+' : ''}
                        {d.adjustmentMarks} marks.
                      </Alert>
                    ) : null}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <TextField
                        label="New final marks"
                        inputMode="decimal"
                        value={marks}
                        onChange={(e) => setMarks(e.target.value)}
                      />
                      <div className="sm:col-span-2">
                        <TextField
                          label="Reason (recorded)"
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                        />
                      </div>
                    </div>
                    {errText(adjust.error) ? (
                      <Alert tone="danger">{errText(adjust.error)}</Alert>
                    ) : null}
                    <div>
                      <Button
                        size="sm"
                        loading={adjust.isPending}
                        disabled={!valid}
                        onClick={() => adjust.mutate()}
                      >
                        Save adjustment
                      </Button>
                    </div>
                  </div>
                </Card>
              ) : null}

              {d.history.length > 0 ? (
                <Card>
                  <CardHeader title="Change history" />
                  <ul className="divide-border divide-y text-sm">
                    {d.history.map((h) => (
                      <li key={h.id} className="px-5 py-2.5">
                        <Badge tone={h.kind === 'ADJUST' ? 'warning' : 'info'}>
                          {h.kind === 'ADJUST' ? 'Adjusted' : 'Re-evaluated'}
                        </Badge>{' '}
                        <span className="tabular-nums">
                          {h.marksBefore} → {h.marksAfter}
                        </span>
                        <span className="text-ink-subtle block text-xs">
                          {h.reason} — {h.changedBy}, {new Date(h.createdAt).toLocaleString()}
                        </span>
                      </li>
                    ))}
                  </ul>
                </Card>
              ) : null}

              <Card>
                <CardHeader title="Every answer" />
                <ReviewList questions={d.questions} />
              </Card>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
