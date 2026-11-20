import { Badge } from '../../components/ui';
import { RichText } from '../../components/RichText';
import { questionImageUrl, type ReviewQuestion } from '../../lib/endpoints';

const OUTCOME = {
  CORRECT: { label: 'Correct', tone: 'success' },
  WRONG: { label: 'Wrong', tone: 'danger' },
  PARTIAL: { label: 'Partly correct', tone: 'warning' },
  UNANSWERED: { label: 'Not answered', tone: 'neutral' },
} as const;

/**
 * Answer-by-answer review: the student's choice beside the key. Used by staff
 * (always) and by students (only when the server released it to them).
 */
export function ReviewList({ questions }: { questions: ReviewQuestion[] }) {
  return (
    <ol className="divide-border divide-y">
      {questions.map((q) => {
        const o = OUTCOME[q.outcome];
        return (
          <li key={q.position} className="p-5">
            <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
              <span className="text-ink font-semibold">Q{q.position}</span>
              <span className="text-ink-subtle">{q.subject}</span>
              <Badge tone={o.tone}>{o.label}</Badge>
              <span className="text-ink-muted tabular-nums">
                {q.score > 0 ? '+' : ''}
                {q.score} of {q.marks}
              </span>
              {q.keyCorrected ? <Badge tone="info">Answer key corrected</Badge> : null}
            </div>
            <RichText text={q.body} />
            {q.imagePath ? (
              <img
                src={questionImageUrl(q.imagePath)}
                alt=""
                className="rounded-control border-border mt-3 max-h-48 border"
              />
            ) : null}
            <ul className="mt-3 flex flex-col gap-1.5">
              {q.options.map((opt, i) => (
                <li
                  key={opt.id}
                  className={`rounded-control flex items-start gap-2 border px-3 py-1.5 text-sm ${
                    opt.correct
                      ? 'border-success bg-success-subtle'
                      : opt.selected
                        ? 'border-danger bg-danger-subtle'
                        : 'border-border'
                  }`}
                >
                  <span className="text-ink-muted">{String.fromCharCode(65 + i)}.</span>
                  <span className="flex-1">
                    <RichText text={opt.body} />
                  </span>
                  <span className="text-xs whitespace-nowrap">
                    {opt.selected ? 'Your answer' : ''}
                    {opt.selected && opt.correct ? ' · ' : ''}
                    {opt.correct ? 'Correct' : ''}
                  </span>
                </li>
              ))}
            </ul>
            {q.explanation ? (
              <div className="border-border mt-3 border-t pt-3">
                <p className="text-ink-subtle mb-1 text-xs font-semibold uppercase">Explanation</p>
                <RichText text={q.explanation} />
              </div>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
