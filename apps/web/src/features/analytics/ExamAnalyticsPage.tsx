import { Fragment, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import {
  Badge,
  Card,
  CardHeader,
  EmptyState,
  PageHeader,
  StatCard,
  Table,
  Td,
  Th,
} from '../../components/ui';
import {
  analytics,
  type ExamAnalytics,
  type LeaderboardEntry,
  type QuestionAnalytics,
} from '../../lib/endpoints';
import { hasPermission, useSession } from '../auth/useAuth';
import { BarChart, Meter, fmt, minutes } from './charts';
import { ExportMenu } from './ExportMenu';

const BAND_LABELS = Array.from({ length: 10 }, (_, i) => String(i * 10));
const TIME_LABELS = Array.from({ length: 10 }, (_, i) => `${i * 10}%`);

export function ExamAnalyticsPage({
  examId: examIdProp,
  embedded = false,
}: { examId?: string; embedded?: boolean } = {}) {
  const params = useParams<{ examId: string }>();
  const examId = examIdProp ?? params.examId;
  const { user } = useSession();
  const exam = useQuery({
    queryKey: ['analytics', examId],
    queryFn: () => analytics.exam(examId!),
    retry: false,
  });
  const questions = useQuery({
    queryKey: ['analytics', examId, 'questions'],
    queryFn: () => analytics.questions(examId!),
    retry: false,
  });
  const board = useQuery({
    queryKey: ['analytics', examId, 'leaderboard'],
    queryFn: () => analytics.leaderboard(examId!, 20),
    retry: false,
  });

  if (exam.isLoading) return <EmptyState title="Loading analytics…" />;
  if (!exam.data) {
    return (
      <EmptyState title="Could not load analytics" hint="You may not have access to this exam." />
    );
  }
  const a = exam.data;
  const canExport = hasPermission(user, 'report.export');
  const base = user?.role === 'ADMIN' ? '/admin' : '/staff';

  return (
    <>
      <PageHeader
        level={embedded ? 2 : 1}
        title={embedded ? 'Analytics' : `${a.exam.name} — analytics`}
        description="Figures cover the students you can see. Terminated attempts are left out."
        action={
          embedded ? undefined : (
            <Link
              className="text-brand text-sm underline"
              to={`${base}/exams/${a.exam.id}/results`}
            >
              Back to results
            </Link>
          )
        }
      />

      <div className="flex flex-col gap-5">
        {canExport ? (
          <Card>
            <div className="p-5">
              <ExportMenu examId={a.exam.id} />
            </div>
          </Card>
        ) : null}

        <Summary a={a} />

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader title="Score distribution" />
            <BarChart
              values={a.scores.bands}
              labels={BAND_LABELS}
              label="Students per score band, in tens of percent"
            />
            <p className="text-ink-subtle px-5 pb-4 text-xs">
              Percentage bands; the lowest band includes negative scores.
            </p>
          </Card>
          <Card>
            <CardHeader title="Time used" />
            <BarChart
              values={a.time.bands}
              labels={TIME_LABELS}
              label="Students per band of exam time used"
            />
            <p className="text-ink-subtle px-5 pb-4 text-xs">
              Share of the {a.time.durationSec / 60}-minute duration used. Average{' '}
              {minutes(a.time.avgSec)}, median {minutes(a.time.medianSec)}.
            </p>
          </Card>
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader title="By subject" />
            <ul className="flex flex-col gap-3 p-5">
              {a.subjects.map((s) => (
                <li key={s.subjectId}>
                  <Meter
                    label={s.name}
                    pct={s.avgPercentage}
                    right={`${s.avgMarks} / ${s.maxMarks} (${fmt(s.avgPercentage, '%')})`}
                  />
                </li>
              ))}
              {a.subjects.length === 0 ? (
                <li className="text-ink-subtle">No results yet.</li>
              ) : null}
            </ul>
          </Card>
          <Card>
            <CardHeader title="By difficulty" />
            {a.difficulty.length === 0 ? (
              <EmptyState title="No results yet" />
            ) : (
              <Table
                head={
                  <tr>
                    <Th>Level</Th>
                    <Th>Shown</Th>
                    <Th>Correct</Th>
                    <Th>Wrong</Th>
                    <Th>Blank</Th>
                    <Th>Accuracy</Th>
                  </tr>
                }
              >
                {a.difficulty.map((d) => (
                  <tr key={d.difficulty}>
                    <Td>{d.difficulty}</Td>
                    <Td className="tabular-nums">{d.shown}</Td>
                    <Td className="tabular-nums">{d.correct}</Td>
                    <Td className="tabular-nums">{d.wrong}</Td>
                    <Td className="tabular-nums">{d.unanswered}</Td>
                    <Td className="tabular-nums">{fmt(d.accuracy, '%')}</Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        </div>

        {a.batches.length > 0 ? (
          <Card>
            <CardHeader title="By batch" />
            <Table
              head={
                <tr>
                  <Th>Batch</Th>
                  <Th>Students</Th>
                  <Th>Mean marks</Th>
                  <Th>Average %</Th>
                  <Th>Passed</Th>
                </tr>
              }
            >
              {a.batches.map((b) => (
                <tr key={b.batchId}>
                  <Td>{b.name}</Td>
                  <Td className="tabular-nums">{b.n}</Td>
                  <Td className="tabular-nums">{b.mean}</Td>
                  <Td className="tabular-nums">{b.avgPercentage}%</Td>
                  <Td className="tabular-nums">
                    {b.passed} / {b.n}
                  </Td>
                </tr>
              ))}
            </Table>
          </Card>
        ) : null}

        <QuestionTable rows={questions.data} loading={questions.isLoading} />
        <Leaderboard rows={board.data} loading={board.isLoading} />
      </div>
    </>
  );
}

function Summary({ a }: { a: ExamAnalytics }) {
  const p = a.participation;
  const s = a.scores;
  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
      <StatCard
        label="Participation"
        value={`${p.started} / ${p.eligible}`}
        hint={`${p.completed} finished${p.terminated ? `, ${p.terminated} terminated` : ''}`}
      />
      <StatCard label="Mean" value={fmt(s.mean)} hint={`of ${a.exam.totalMarks}`} />
      <StatCard label="Median" value={fmt(s.median)} hint={`Spread ${fmt(s.stddev)}`} />
      <StatCard
        label="Pass rate"
        value={fmt(s.passPct, '%')}
        hint={`${s.passed} passed · mark ${a.exam.passMarks}`}
      />
      <StatCard label="Range" value={`${fmt(s.min)} to ${fmt(s.max)}`} />
    </div>
  );
}

/** Shown when many strong students still miss a question, or a key was corrected. */
function flag(q: QuestionAnalytics): { tone: 'warning' | 'info'; text: string } | null {
  if (q.keyCorrected) return { tone: 'info', text: 'Key corrected' };
  if (q.discrimination !== null && q.discrimination < 0.1) {
    return { tone: 'warning', text: 'Low discrimination' };
  }
  return null;
}

function QuestionTable({ rows, loading }: { rows?: QuestionAnalytics[]; loading: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Card>
      <CardHeader title="Question analysis" />
      {loading ? (
        <EmptyState title="Loading…" />
      ) : !rows || rows.length === 0 ? (
        <EmptyState title="No question data yet" hint="It appears once students have submitted." />
      ) : (
        <>
          <Table
            head={
              <tr>
                <Th>#</Th>
                <Th>Question</Th>
                <Th>Level</Th>
                <Th>Accuracy</Th>
                <Th>Discrimination</Th>
                <Th>Avg time</Th>
                <Th>Note</Th>
              </tr>
            }
          >
            {rows.map((q, i) => {
              const f = flag(q);
              const isOpen = open === q.questionId;
              return (
                <Fragment key={q.questionId}>
                  <tr className="hover:bg-surface-muted">
                    <Td className="tabular-nums">{i + 1}</Td>
                    <Td>
                      <button
                        type="button"
                        className="text-brand max-w-md text-left underline"
                        aria-expanded={isOpen}
                        onClick={() => setOpen(isOpen ? null : q.questionId)}
                      >
                        {q.body.replace(/\s+/g, ' ').slice(0, 90) || `Question ${i + 1}`}
                      </button>
                    </Td>
                    <Td>{q.difficulty ?? '—'}</Td>
                    <Td className="tabular-nums">{fmt(q.accuracy, '%')}</Td>
                    <Td className="tabular-nums">{fmt(q.discrimination)}</Td>
                    <Td className="tabular-nums">{minutes(q.avgTimeSec)}</Td>
                    <Td>{f ? <Badge tone={f.tone}>{f.text}</Badge> : null}</Td>
                  </tr>
                  {isOpen ? (
                    <tr>
                      <td colSpan={7} className="bg-surface-muted px-5 py-4">
                        <p className="text-ink-muted mb-3 text-xs">
                          {q.shown} shown · {q.correct} correct · {q.partial} partly · {q.wrong}{' '}
                          wrong · {q.unanswered} left blank
                        </p>
                        <ul className="flex max-w-2xl flex-col gap-2">
                          {q.options.map((o) => (
                            <li key={o.optionId}>
                              <Meter
                                label={`${o.isKey ? '✓ ' : ''}${o.body}`}
                                pct={o.share}
                                right={`${o.chosen} chose · ${fmt(o.share, '%')}`}
                                tone={o.isKey ? 'success' : 'brand'}
                              />
                            </li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </Table>
          <p className="text-ink-subtle px-5 py-3 text-xs">
            Discrimination compares the top and bottom 27% of students; near zero or negative means
            the question does not separate strong from weak. It needs at least 10 students.
          </p>
        </>
      )}
    </Card>
  );
}

function Leaderboard({ rows, loading }: { rows?: LeaderboardEntry[]; loading: boolean }) {
  return (
    <Card>
      <CardHeader title="Top scorers" />
      {loading ? (
        <EmptyState title="Loading…" />
      ) : !rows || rows.length === 0 ? (
        <EmptyState title="No ranked results yet" />
      ) : (
        <Table
          head={
            <tr>
              <Th>Rank</Th>
              <Th>Student</Th>
              <Th>Batch</Th>
              <Th>Marks</Th>
              <Th>%</Th>
            </tr>
          }
        >
          {rows.map((r) => (
            <tr key={r.studentId}>
              <Td className="tabular-nums">{r.rank}</Td>
              <Td>
                {r.name} <span className="text-ink-subtle text-xs">{r.studentCode}</span>
              </Td>
              <Td>{r.batch ?? '—'}</Td>
              <Td className="tabular-nums">
                {r.marks} / {r.maxMarks}
              </Td>
              <Td className="tabular-nums">{r.percentage}%</Td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}
