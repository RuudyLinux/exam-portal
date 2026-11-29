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
import { studentAnalytics } from '../../lib/endpoints';
import { BarChart, Meter, fmt } from '../analytics/charts';

/** A student's own progress, built only from results released to them. */
export function StudentProgressPage({ embedded = false }: { embedded?: boolean } = {}) {
  const q = useQuery({ queryKey: ['student-analytics'], queryFn: studentAnalytics.mine });
  const d = q.data;

  return (
    <>
      <PageHeader
        level={embedded ? 2 : 1}
        title="My progress"
        description="Built from the results your examiners have released."
      />
      {q.isLoading ? (
        <EmptyState title="Loading…" />
      ) : !d || d.history.length === 0 ? (
        <Card>
          <EmptyState
            title="Nothing to show yet"
            hint="Your progress appears here once a result has been released."
          />
        </Card>
      ) : (
        <div className="flex max-w-3xl flex-col gap-5">
          <div className="grid grid-cols-2 gap-4">
            <StatCard label="Exams" value={d.history.length} />
            <StatCard label="Average" value={fmt(d.average, '%')} />
          </div>

          <Card>
            <CardHeader title="Score by exam" />
            <BarChart
              values={d.history.map((h) => Math.max(0, Math.round(h.percentage)))}
              labels={d.history.map((_, i) => String(i + 1))}
              label="Percentage scored in each exam, oldest first"
            />
            <ol className="text-ink-muted flex flex-col gap-1 px-5 pb-4 text-xs">
              {d.history.map((h, i) => (
                <li key={h.examId}>
                  {i + 1}. {h.name}: {h.percentage}%
                </li>
              ))}
            </ol>
          </Card>

          <Card>
            <CardHeader title="Strong and weak subjects" />
            <ul className="flex flex-col gap-3 p-5">
              {d.subjects.map((s, i) => (
                <li key={s.code}>
                  <Meter
                    label={s.name}
                    pct={s.percentage}
                    tone={
                      i === 0
                        ? 'success'
                        : i === d.subjects.length - 1 && d.subjects.length > 1
                          ? 'danger'
                          : 'brand'
                    }
                    right={`${fmt(s.percentage, '%')} over ${s.exams} exam${s.exams === 1 ? '' : 's'}`}
                  />
                </li>
              ))}
            </ul>
            <p className="text-ink-subtle px-5 pb-4 text-xs">
              Strongest first. Marks are added up across exams, so a subject with more questions
              counts for more.
            </p>
          </Card>
        </div>
      )}
    </>
  );
}

/** The leaderboard, only where the examiner switched it on and the exam has closed. */
export function StudentLeaderboardPage() {
  const { examId } = useParams<{ examId: string }>();
  const q = useQuery({
    queryKey: ['student-leaderboard', examId],
    queryFn: () => studentAnalytics.leaderboard(examId!, 20),
    retry: false,
  });

  if (q.isLoading) return <EmptyState title="Loading…" />;
  if (!q.data) {
    return (
      <EmptyState
        title="The leaderboard is not available"
        hint="Your examiner has not turned it on, or the exam has not closed yet."
      />
    );
  }
  const d = q.data;

  return (
    <>
      <PageHeader title="Leaderboard" description={`${d.counted} students ranked`} />
      <div className="flex max-w-3xl flex-col gap-5">
        {d.me ? (
          <Card>
            <div className="flex flex-wrap items-center gap-6 p-5">
              <div>
                <p className="text-ink-subtle text-xs uppercase">Your rank</p>
                <p className="text-ink text-2xl font-semibold tabular-nums">{d.me.rank}</p>
              </div>
              <div>
                <p className="text-ink-subtle text-xs uppercase">Your marks</p>
                <p className="text-ink text-2xl font-semibold tabular-nums">
                  {d.me.marks} / {d.me.maxMarks}
                </p>
              </div>
            </div>
          </Card>
        ) : null}
        <Card>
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
            {d.top.map((r) => (
              <tr key={`${r.rank}-${r.name}`} className={r.isMe ? 'bg-brand-subtle' : undefined}>
                <Td className="tabular-nums">{r.rank}</Td>
                <Td>
                  {r.name} {r.isMe ? <Badge tone="info">You</Badge> : null}
                </Td>
                <Td>{r.batch ?? '—'}</Td>
                <Td className="tabular-nums">
                  {r.marks} / {r.maxMarks}
                </Td>
                <Td className="tabular-nums">{r.percentage}%</Td>
              </tr>
            ))}
          </Table>
        </Card>
        <Link className="text-brand text-sm underline" to="/student/results">
          Back to my results
        </Link>
      </div>
    </>
  );
}
