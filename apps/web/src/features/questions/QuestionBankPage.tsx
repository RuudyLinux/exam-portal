import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  PageHeader,
  SelectField,
  StatCard,
  Table,
  Td,
  TextField,
  Th,
} from '../../components/ui';
import { ApiError } from '../../lib/api';
import { academics, questions, type QuestionListRow } from '../../lib/endpoints';
import { hasPermission, useSession } from '../auth/useAuth';
import { QuestionEditorDialog } from './QuestionEditorDialog';
import { QuestionImportDialog } from './QuestionImportDialog';

const PAGE_SIZE = 20;

const STATUS_TONE = { DRAFT: 'warning', ACTIVE: 'success', RETIRED: 'neutral' } as const;

/** Question text is Markdown/LaTeX; the list shows it as flat, shortened text. */
const plain = (s: string, max = 110): string => {
  const flat = s.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
};

const titleCase = (s: string): string => s.charAt(0) + s.slice(1).toLowerCase();

export function QuestionBankPage() {
  const { user } = useSession();
  const queryClient = useQueryClient();
  const can = (code: string) => hasPermission(user, code);

  const [search, setSearch] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [difficulty, setDifficulty] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [editor, setEditor] = useState<{ id?: string } | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const subjects = useQuery({ queryKey: ['subjects'], queryFn: academics.subjects });
  const stats = useQuery({ queryKey: ['question-stats'], queryFn: questions.stats });
  const list = useQuery({
    queryKey: ['questions', { search, subjectId, difficulty, status, page }],
    queryFn: () =>
      questions.list({
        q: search || undefined,
        subjectId: subjectId ? Number(subjectId) : undefined,
        difficulty: difficulty || undefined,
        status: status || undefined,
        page,
        limit: PAGE_SIZE,
      }),
  });

  const act = useMutation({
    mutationFn: (a: { kind: 'approve' | 'retire' | 'duplicate' | 'remove'; id: string }) =>
      questions[a.kind](a.id).then(() => undefined),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['questions'] });
      void queryClient.invalidateQueries({ queryKey: ['question-stats'] });
    },
    onError: (err) => setActionError(err instanceof ApiError ? err.message : 'Action failed.'),
  });

  const total = list.data?.meta.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const countOf = (s: string) => stats.data?.byStatus.find((x) => x.status === s)?.count ?? 0;

  /** Changing a filter returns to page 1, or the new result set could sit past its last page. */
  const filter = (setter: (v: string) => void) => (v: string) => {
    setter(v);
    setPage(1);
  };

  const rowActions = (q: QuestionListRow) => (
    <div className="flex flex-wrap justify-end gap-1">
      {can('question.edit') ? (
        <Button variant="ghost" size="sm" onClick={() => setEditor({ id: q.id })}>
          Edit
        </Button>
      ) : null}
      {can('question.create') ? (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => act.mutate({ kind: 'duplicate', id: q.id })}
        >
          Duplicate
        </Button>
      ) : null}
      {can('question.approve') && q.status !== 'ACTIVE' ? (
        <Button variant="ghost" size="sm" onClick={() => act.mutate({ kind: 'approve', id: q.id })}>
          Approve
        </Button>
      ) : null}
      {can('question.approve') && q.status === 'ACTIVE' ? (
        <Button variant="ghost" size="sm" onClick={() => act.mutate({ kind: 'retire', id: q.id })}>
          Retire
        </Button>
      ) : null}
      {can('question.delete') ? (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            if (window.confirm('Delete this question? It will be hidden from the bank.')) {
              act.mutate({ kind: 'remove', id: q.id });
            }
          }}
        >
          Delete
        </Button>
      ) : null}
    </div>
  );

  return (
    <>
      <PageHeader
        title="Question Bank"
        description={
          user?.role === 'STAFF'
            ? 'Questions in the subjects assigned to you.'
            : 'All questions, by subject, chapter and topic.'
        }
        action={
          <div className="flex gap-2">
            {can('question.import') ? (
              <Button variant="secondary" onClick={() => setImportOpen(true)}>
                Import ZIP
              </Button>
            ) : null}
            {can('question.create') ? (
              <Button onClick={() => setEditor({})}>New question</Button>
            ) : null}
          </div>
        }
      />

      <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Total questions" value={stats.data?.total ?? '—'} />
        <StatCard
          label="Active"
          value={stats.data ? countOf('ACTIVE') : '—'}
          hint="Usable in exams"
        />
        <StatCard
          label="Drafts"
          value={stats.data ? countOf('DRAFT') : '—'}
          hint="Awaiting approval"
        />
        <StatCard label="Retired" value={stats.data ? countOf('RETIRED') : '—'} />
      </div>

      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-4">
        <TextField
          label="Search"
          placeholder="Words in the question or options"
          value={search}
          onChange={(e) => filter(setSearch)(e.target.value)}
        />
        <SelectField
          label="Subject"
          value={subjectId}
          onChange={(e) => filter(setSubjectId)(e.target.value)}
        >
          <option value="">All subjects</option>
          {subjects.data?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.code} · {s.name}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Difficulty"
          value={difficulty}
          onChange={(e) => filter(setDifficulty)(e.target.value)}
        >
          <option value="">Any</option>
          <option value="EASY">Easy</option>
          <option value="MEDIUM">Medium</option>
          <option value="HARD">Hard</option>
        </SelectField>
        <SelectField
          label="Status"
          value={status}
          onChange={(e) => filter(setStatus)(e.target.value)}
        >
          <option value="">Any</option>
          <option value="DRAFT">Draft</option>
          <option value="ACTIVE">Active</option>
          <option value="RETIRED">Retired</option>
        </SelectField>
      </div>

      {actionError ? (
        <div className="mb-4">
          <Alert tone="danger">{actionError}</Alert>
        </div>
      ) : null}

      <Card>
        {list.isLoading ? (
          <EmptyState title="Loading questions…" />
        ) : list.isError ? (
          <EmptyState title="Could not load questions" hint="Check the server connection." />
        ) : total === 0 ? (
          <EmptyState
            title="No questions found"
            hint={
              search || subjectId || difficulty || status
                ? 'Nothing matches these filters.'
                : 'Create a question or import a ZIP to get started.'
            }
          />
        ) : (
          <Table
            head={
              <tr>
                <Th>Question</Th>
                <Th>Subject</Th>
                <Th>Difficulty</Th>
                <Th>Marks</Th>
                <Th>Status</Th>
                <Th>
                  <span className="sr-only">Actions</span>
                </Th>
              </tr>
            }
          >
            {list.data!.data.map((q) => (
              <tr key={q.id} className="hover:bg-surface-muted align-top">
                <Td className="max-w-md">
                  <span>{plain(q.body)}</span>
                  <span className="text-ink-subtle mt-0.5 block text-xs">
                    {[q.chapter?.name, q.topic?.name].filter(Boolean).join(' › ') || 'No chapter'} ·{' '}
                    {q.type === 'MULTI_CORRECT' ? 'Multiple correct' : 'Single correct'} ·{' '}
                    {q._count.options} options
                  </span>
                </Td>
                <Td>{q.subject.code}</Td>
                <Td>{titleCase(q.difficulty)}</Td>
                <Td className="tabular-nums">
                  +{Number(q.defaultMarks)} / −{Number(q.defaultNegativeMarks)}
                </Td>
                <Td>
                  <Badge tone={STATUS_TONE[q.status]}>{titleCase(q.status)}</Badge>
                </Td>
                <Td>{rowActions(q)}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      {pageCount > 1 ? (
        <div className="text-ink-muted mt-4 flex items-center justify-between text-sm">
          <span>
            Page {page} of {pageCount} · {total} questions
          </span>
          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
            >
              Previous
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={page >= pageCount}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      ) : null}

      {editor ? (
        <QuestionEditorDialog questionId={editor.id} onClose={() => setEditor(null)} />
      ) : null}
      {importOpen ? <QuestionImportDialog onClose={() => setImportOpen(false)} /> : null}
    </>
  );
}
