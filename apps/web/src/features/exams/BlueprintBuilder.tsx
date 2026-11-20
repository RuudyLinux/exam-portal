import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button } from '../../components/ui';
import { academics, allChapters, exams } from '../../lib/endpoints';

export interface RuleDraft {
  subjectId: string;
  chapterId: string;
  difficulty: string;
  questionCount: string;
  marksOverride: string;
  negativeOverride: string;
}

export const blankRule = (): RuleDraft => ({
  subjectId: '',
  chapterId: '',
  difficulty: '',
  questionCount: '10',
  marksOverride: '',
  negativeOverride: '',
});

/** Draft rows to the API shape. Returns null while any row is incomplete. */
export function rulesToPayload(rows: RuleDraft[]) {
  const out = [];
  for (const r of rows) {
    const count = Number(r.questionCount);
    if (!r.subjectId || !Number.isInteger(count) || count < 1) return null;
    out.push({
      subjectId: Number(r.subjectId),
      chapterId: r.chapterId ? Number(r.chapterId) : null,
      difficulty: r.difficulty || null,
      questionCount: count,
      marksOverride: r.marksOverride ? Number(r.marksOverride) : null,
      negativeOverride: r.negativeOverride === '' ? null : Number(r.negativeOverride),
    });
  }
  return out;
}

const CELL =
  'rounded-control border-border bg-surface text-ink h-9 w-full border px-2 text-sm disabled:bg-surface-sunken';

/**
 * Rule builder with live feasibility.
 *
 * Every change is re-checked against the real question bank, so an impossible
 * blueprint is flagged while it is being typed, with the exact shortfall per
 * rule, rather than discovered at publish.
 */
export function BlueprintBuilder({
  rows,
  onChange,
  defaultMarks,
  readOnly = false,
}: {
  rows: RuleDraft[];
  onChange: (rows: RuleDraft[]) => void;
  defaultMarks: number;
  readOnly?: boolean;
}) {
  const subjects = useQuery({ queryKey: ['subjects'], queryFn: academics.subjects });
  const chapters = useQuery({ queryKey: ['chapters', 'all'], queryFn: allChapters });

  // Debounced, so a burst of typing is one request.
  const payload = rulesToPayload(rows);
  const key = JSON.stringify([payload, defaultMarks]);
  const [debounced, setDebounced] = useState(key);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(key), 350);
    return () => clearTimeout(t);
  }, [key]);

  const check = useQuery({
    queryKey: ['blueprint-check', debounced],
    queryFn: () => exams.checkRules(payload!, defaultMarks),
    enabled: payload !== null && payload.length > 0,
    staleTime: 10_000,
  });

  const set = (i: number, patch: Partial<RuleDraft>) =>
    onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <div className="flex flex-col gap-3">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] text-sm">
          <thead className="text-ink-muted text-left text-xs font-semibold uppercase">
            <tr>
              <th className="px-1 pb-2">#</th>
              <th className="px-1 pb-2">Subject</th>
              <th className="px-1 pb-2">Chapter</th>
              <th className="px-1 pb-2">Difficulty</th>
              <th className="px-1 pb-2">Count</th>
              <th className="px-1 pb-2">Marks</th>
              <th className="px-1 pb-2">Negative</th>
              <th className="px-1 pb-2">Pool</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const result = check.data?.rules[i];
              const subjectChapters = chapters.data?.filter(
                (c) => c.subjectId === Number(r.subjectId),
              );
              return (
                <tr key={i} className="align-top">
                  <td className="text-ink-muted px-1 py-1.5">{i + 1}</td>
                  <td className="px-1 py-1">
                    <select
                      aria-label={`Rule ${i + 1} subject`}
                      className={CELL}
                      value={r.subjectId}
                      disabled={readOnly}
                      onChange={(e) => set(i, { subjectId: e.target.value, chapterId: '' })}
                    >
                      <option value="">Select…</option>
                      {subjects.data?.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.code} · {s.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-1 py-1">
                    <select
                      aria-label={`Rule ${i + 1} chapter`}
                      className={CELL}
                      value={r.chapterId}
                      disabled={readOnly || !r.subjectId}
                      onChange={(e) => set(i, { chapterId: e.target.value })}
                    >
                      <option value="">Any chapter</option>
                      {subjectChapters?.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-1 py-1">
                    <select
                      aria-label={`Rule ${i + 1} difficulty`}
                      className={CELL}
                      value={r.difficulty}
                      disabled={readOnly}
                      onChange={(e) => set(i, { difficulty: e.target.value })}
                    >
                      <option value="">Any</option>
                      <option value="EASY">Easy</option>
                      <option value="MEDIUM">Medium</option>
                      <option value="HARD">Hard</option>
                    </select>
                  </td>
                  <td className="w-20 px-1 py-1">
                    <input
                      aria-label={`Rule ${i + 1} question count`}
                      inputMode="numeric"
                      className={CELL}
                      value={r.questionCount}
                      disabled={readOnly}
                      onChange={(e) => set(i, { questionCount: e.target.value })}
                    />
                  </td>
                  <td className="w-20 px-1 py-1">
                    <input
                      aria-label={`Rule ${i + 1} marks`}
                      inputMode="decimal"
                      placeholder={String(defaultMarks)}
                      className={CELL}
                      value={r.marksOverride}
                      disabled={readOnly}
                      onChange={(e) => set(i, { marksOverride: e.target.value })}
                    />
                  </td>
                  <td className="w-20 px-1 py-1">
                    <input
                      aria-label={`Rule ${i + 1} negative marks`}
                      inputMode="decimal"
                      placeholder="default"
                      className={CELL}
                      value={r.negativeOverride}
                      disabled={readOnly}
                      onChange={(e) => set(i, { negativeOverride: e.target.value })}
                    />
                  </td>
                  <td className="px-1 py-2.5 text-xs whitespace-nowrap">
                    {result ? (
                      <span className={result.ok ? 'text-success' : 'text-danger font-medium'}>
                        {result.ok ? '✓' : '✕'} {result.available} available
                      </span>
                    ) : (
                      <span className="text-ink-subtle">—</span>
                    )}
                  </td>
                  <td className="px-1 py-1">
                    {readOnly ? null : (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Remove rule ${i + 1}`}
                        disabled={rows.length <= 1}
                        onClick={() => onChange(rows.filter((_, j) => j !== i))}
                      >
                        ✕
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {readOnly ? null : (
        <div>
          <Button variant="secondary" size="sm" onClick={() => onChange([...rows, blankRule()])}>
            Add rule
          </Button>
        </div>
      )}

      {check.data ? (
        <div className="flex flex-col gap-2">
          <p className="text-ink-muted text-sm">
            <strong className="text-ink">{check.data.totalQuestions}</strong> questions ·{' '}
            <strong className="text-ink">{check.data.totalMarks}</strong> marks
          </p>
          {check.data.rules
            .filter((r) => r.message)
            .map((r) => (
              <Alert key={r.index} tone="danger">
                {r.message}
              </Alert>
            ))}
          {check.data.feasible ? (
            <Alert tone="success">The question bank can build this paper.</Alert>
          ) : null}
        </div>
      ) : payload === null ? (
        <p className="text-ink-subtle text-sm">Complete every rule to check the question bank.</p>
      ) : null}
    </div>
  );
}
