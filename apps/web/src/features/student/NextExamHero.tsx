import { ArrowRight, Clock, FileText, Play } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { StudentExamRow } from '../../lib/endpoints';
import { formatCountdown, useNow } from '../../lib/countdown';

/** The one thing a student most likely came here for. */
export function NextExamHero({ exam }: { exam: StudentExamRow }) {
  const now = useNow();
  const open = exam.phase === 'AVAILABLE' || exam.phase === 'IN_PROGRESS';
  const resume = exam.phase === 'IN_PROGRESS';

  return (
    <section
      aria-label="Next exam"
      className="bg-brand-gradient shadow-brand/20 relative overflow-hidden rounded-3xl p-6 text-white shadow-xl sm:p-8"
    >
      <span
        aria-hidden="true"
        className="absolute -top-16 -right-16 h-56 w-56 rounded-full bg-white/10"
      />
      <span
        aria-hidden="true"
        className="absolute right-24 -bottom-24 h-48 w-48 rounded-full bg-white/5"
      />

      <div className="relative">
        <p className="text-xs font-semibold tracking-widest text-white/75 uppercase">Next exam</p>
        <h2 className="mt-1 text-2xl font-extrabold tracking-tight sm:text-3xl">{exam.name}</h2>
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-white/85">
          <span className="inline-flex items-center gap-1.5">
            <Clock className="h-4 w-4" />
            {exam.durationMinutes} min
          </span>
          <span className="inline-flex items-center gap-1.5">
            <FileText className="h-4 w-4" />
            {exam.totalQuestions} questions · {exam.totalMarks} marks
          </span>
        </div>

        <div className="mt-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-white/70">{open ? 'Status' : 'Starts in'}</p>
            {open ? (
              <p className="font-display text-3xl font-extrabold">Open now</p>
            ) : (
              <p
                role="timer"
                className="font-display text-3xl font-extrabold tabular-nums sm:text-4xl"
              >
                {formatCountdown(new Date(exam.windowStart).getTime() - now)}
              </p>
            )}
          </div>
          {/* Always via the instructions page, which owns starting and resuming. */}
          <Link
            to={`/student/exams/${exam.examId}`}
            className="text-brand inline-flex items-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-bold shadow-lg transition-transform duration-150 hover:-translate-y-0.5"
          >
            {open ? <Play className="h-4 w-4" /> : null}
            {resume ? 'Resume exam' : open ? 'Start from instructions' : 'View instructions'}
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </div>
    </section>
  );
}
