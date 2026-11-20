import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { RESPONSE_STATE_LABELS, type ResponseState } from '@exam/shared';
import { Alert, Button, Card, CardHeader, EmptyState, PageHeader } from '../../components/ui';
import { RichText } from '../../components/RichText';
import { ApiError } from '../../lib/api';
import { examSession, studentExams } from '../../lib/endpoints';

const LEGEND: [ResponseState, string][] = [
  ['NOT_VISITED', 'bg-[var(--color-palette-not-visited)]'],
  ['NOT_ANSWERED', 'bg-[var(--color-palette-not-answered)]'],
  ['ANSWERED', 'bg-[var(--color-palette-answered)]'],
  ['MARKED', 'bg-[var(--color-palette-marked)] rounded-full'],
  [
    'ANSWERED_MARKED',
    'bg-[var(--color-palette-marked)] rounded-full ring-2 ring-[var(--color-palette-answered)]',
  ],
];

const fmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeStyle: 'short' });

/** The page a student reads before the timer starts. */
export function ExamInstructionsPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [agreed, setAgreed] = useState(false);

  const info = useQuery({
    queryKey: ['student-exam', id],
    queryFn: () => studentExams.instructions(id!),
    retry: false,
  });

  const start = useMutation({
    mutationFn: async () => {
      // Fullscreen needs a user gesture, so it is requested here, on the click.
      // A refusal is not an error: the exam still starts, and leaving
      // fullscreen is only ever recorded as evidence.
      try {
        await document.documentElement.requestFullscreen?.();
      } catch {
        // ignore
      }
      return examSession.start(id!);
    },
    onSuccess: ({ sessionId }) => navigate(`/exam/${sessionId}`),
  });

  if (info.isLoading) return <EmptyState title="Loading instructions…" />;
  if (info.isError || !info.data) {
    const denied = info.error instanceof ApiError && info.error.status === 403;
    return (
      <EmptyState
        title={denied ? 'You are not assigned to this exam' : 'Could not load this exam'}
        hint={
          denied
            ? 'Ask your invigilator if you think this is a mistake.'
            : 'Check the connection and reload.'
        }
      />
    );
  }

  const e = info.data;
  const canStart = e.phase === 'AVAILABLE' || e.phase === 'IN_PROGRESS';
  const resuming = e.phase === 'IN_PROGRESS';
  const error =
    start.error instanceof ApiError
      ? start.error.message
      : start.error
        ? 'Could not start the exam.'
        : null;

  return (
    <>
      <PageHeader
        title={e.name}
        description={`${e.durationMinutes} minutes · ${e.totalQuestions} questions · ${e.totalMarks} marks`}
      />
      <div className="flex max-w-3xl flex-col gap-5">
        {e.phase === 'UPCOMING' ? (
          <Alert tone="info">This exam opens on {fmt.format(new Date(e.windowStart))}.</Alert>
        ) : null}
        {e.requireSeb ? (
          <Alert tone="info" title="Safe Exam Browser required">
            This exam must be taken in Safe Exam Browser, opened with the file your examiner gave
            you. It will not start in an ordinary browser.
          </Alert>
        ) : null}
        {e.phase === 'COMPLETED' || e.phase === 'MISSED' ? (
          <Alert tone="warning">
            {e.phase === 'MISSED'
              ? 'The window for this exam has closed.'
              : 'You have already completed this exam.'}
          </Alert>
        ) : null}

        <Card>
          <CardHeader title="Marking" />
          <ul className="text-ink flex list-disc flex-col gap-1.5 p-5 pl-9 text-sm">
            <li>Each correct answer scores +{e.marking.correct}.</li>
            <li>Each wrong answer costs −{e.marking.incorrect}. Unanswered questions score 0.</li>
            {e.marking.multiCorrectPolicy === 'PARTIAL_CREDIT' ? (
              <li>
                For questions with several correct options, partial credit applies if you pick no
                wrong option.
              </li>
            ) : null}
            <li>
              {e.allowBackNavigation
                ? 'You may move back and forth between questions.'
                : 'You cannot return to an earlier question once you move on.'}
            </li>
            <li>
              The timer starts when you press Start. It is kept by the server and keeps running if
              you disconnect.
            </li>
          </ul>
        </Card>

        {e.instructions ? (
          <Card>
            <CardHeader title="Instructions from your examiner" />
            <div className="p-5">
              <RichText text={e.instructions} />
            </div>
          </Card>
        ) : null}

        <Card>
          <CardHeader title="Question palette" />
          <ul className="grid grid-cols-1 gap-2 p-5 text-sm sm:grid-cols-2">
            {LEGEND.map(([state, cls]) => (
              <li key={state} className="flex items-center gap-3">
                <span className={`inline-block h-6 w-6 ${cls}`} />
                {RESPONSE_STATE_LABELS[state]}
              </li>
            ))}
          </ul>
        </Card>

        <Card>
          <CardHeader title="If something goes wrong" />
          <ul className="text-ink flex list-disc flex-col gap-1.5 p-5 pl-9 text-sm">
            <li>
              Your answers are saved to the server as you work. If the page closes, sign in again
              and press Resume: you return to the same paper with your answers.
            </li>
            <li>
              If the connection drops, keep working. Answers are kept on this computer and sent when
              it returns.
            </li>
            <li>
              Raise your hand for any problem. Leaving the page or the full-screen view is recorded
              for your invigilator to review.
            </li>
          </ul>
        </Card>

        {canStart ? (
          <div className="flex flex-col gap-3">
            <label className="text-ink flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={agreed}
                onChange={(ev) => setAgreed(ev.target.checked)}
              />
              I have read the instructions and I am ready to {resuming ? 'resume' : 'begin'}.
            </label>
            {error ? <Alert tone="danger">{error}</Alert> : null}
            <div>
              <Button
                size="lg"
                disabled={!agreed}
                loading={start.isPending}
                onClick={() => start.mutate()}
              >
                {resuming ? 'Resume exam' : 'Start exam'}
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </>
  );
}
