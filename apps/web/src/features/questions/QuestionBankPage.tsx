import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  BookOpen,
  CheckCircle2,
  Copy,
  FileArchive,
  FilePen,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  Alert,
  Badge,
  Button,
  DataTable,
  Drawer,
  Menu,
  PageHeader,
  Skeleton,
  StatCard,
  toast,
  type Column,
  type MenuEntry,
} from '../../components/ui';
import { CONTROL } from '../../components/ui/Field';
import { RichText } from '../../components/RichText';
import { ApiError } from '../../lib/api';
import { cn } from '../../lib/cn';
import { academics, questions, type QuestionListRow } from '../../lib/endpoints';
import { useDebouncedValue } from '../../lib/useDebouncedValue';
import { hasPermission, useSession } from '../auth/useAuth';
import { QuestionEditorDialog } from './QuestionEditorDialog';
import { QuestionImportDialog } from './QuestionImportDialog';

const PAGE_SIZE = 20;

const STATUS_TONE = { DRAFT: 'warning', ACTIVE: 'success', RETIRED: 'neutral' } as const;
const DIFFICULTY_TONE = { EASY: 'success', MEDIUM: 'info', HARD: 'danger' } as const;

/** Question text is Markdown/LaTeX; the list shows it as flat, shortened text. */
const plain = (s: string, max = 110): string => {
  const flat = s.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
};

const titleCase = (s: string): string => s.charAt(0) + s.slice(1).toLowerCase();

type ActionKind = 'approve' | 'retire' | 'duplicate' | 'remove';

const ACTION_DONE: Record<ActionKind, string> = {
  approve: 'Question approved',
  retire: 'Question retired',
  duplicate: 'Question duplicated as a draft',
  remove: 'Question deleted',
};

function FilterSelect({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  children: React.ReactNode;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cn(CONTROL, 'border-border h-9 w-auto min-w-32')}
    >
      {children}
    </select>
  );
}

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
  const [previewing, setPreviewing] = useState<QuestionListRow | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const q = useDebouncedValue(search.trim(), 300);

  const subjects = useQuery({ queryKey: ['subjects'], queryFn: academics.subjects });
  const stats = useQuery({ queryKey: ['question-stats'], queryFn: questions.stats });
  const list = useQuery({
    queryKey: ['questions', { q, subjectId, difficulty, status, page }],
    queryFn: () =>
      questions.list({
        q: q || undefined,
        subjectId: subjectId ? Number(subjectId) : undefined,
        difficulty: difficulty || undefined,
        status: status || undefined,
        page,
        limit: PAGE_SIZE,
      }),
    placeholderData: (prev) => prev,
  });

  const act = useMutation({
    mutationFn: (a: { kind: ActionKind; id: string }) =>
      questions[a.kind](a.id).then(() => undefined),
    onSuccess: (_, a) => {
      setActionError(null);
      toast.success(ACTION_DONE[a.kind]);
      void queryClient.invalidateQueries({ queryKey: ['questions'] });
      void queryClient.invalidateQueries({ queryKey: ['question-stats'] });
    },
    onError: (err) => setActionError(err instanceof ApiError ? err.message : 'Action failed.'),
  });

  const total = list.data?.meta.total ?? 0;
  const countOf = (s: string) => stats.data?.byStatus.find((x) => x.status === s)?.count ?? 0;
  const filtered = Boolean(q || subjectId || difficulty || status);

  /** Changing a filter returns to page 1, or the new result set could sit past its last page. */
  const filter = (setter: (v: string) => void) => (v: string) => {
    setter(v);
    setPage(1);
  };

  const rowActions = (row: QuestionListRow): MenuEntry[] => {
    const items: MenuEntry[] = [];
    if (can('question.edit'))
      items.push({
        label: 'Edit',
        icon: <Pencil className="h-4 w-4" />,
        onSelect: () => setEditor({ id: row.id }),
      });
    if (can('question.create'))
      items.push({
        label: 'Duplicate',
        icon: <Copy className="h-4 w-4" />,
        onSelect: () => act.mutate({ kind: 'duplicate', id: row.id }),
      });
    if (can('question.approve') && row.status !== 'ACTIVE')
      items.push({
        label: 'Approve',
        icon: <CheckCircle2 className="h-4 w-4" />,
        onSelect: () => act.mutate({ kind: 'approve', id: row.id }),
      });
    if (can('question.approve') && row.status === 'ACTIVE')
      items.push({
        label: 'Retire',
        icon: <Archive className="h-4 w-4" />,
        onSelect: () => act.mutate({ kind: 'retire', id: row.id }),
      });
    if (can('question.delete')) {
      if (items.length) items.push('separator');
      items.push({
        label: 'Delete',
        icon: <Trash2 className="h-4 w-4" />,
        danger: true,
        onSelect: () => {
          if (window.confirm('Delete this question? It will be hidden from the bank.')) {
            act.mutate({ kind: 'remove', id: row.id });
          }
        },
      });
    }
    return items;
  };

  const columns: Column<QuestionListRow>[] = [
    {
      key: 'question',
      header: 'Question',
      className: 'max-w-md',
      cell: (row) => (
        <div>
          <p className="text-ink font-medium">{plain(row.body)}</p>
          <p className="text-ink-subtle mt-0.5 text-xs">
            {[row.chapter?.name, row.topic?.name].filter(Boolean).join(' › ') || 'No chapter'} ·{' '}
            {row.type === 'MULTI_CORRECT' ? 'Multiple correct' : 'Single correct'} ·{' '}
            {row._count.options} options
          </p>
        </div>
      ),
    },
    {
      key: 'subject',
      header: 'Subject',
      cell: (row) => (
        <span className="bg-surface-sunken text-ink-muted rounded-md px-2 py-0.5 font-mono text-xs font-semibold">
          {row.subject.code}
        </span>
      ),
    },
    {
      key: 'difficulty',
      header: 'Difficulty',
      cell: (row) => (
        <Badge tone={DIFFICULTY_TONE[row.difficulty]}>{titleCase(row.difficulty)}</Badge>
      ),
    },
    {
      key: 'marks',
      header: 'Marks',
      className: 'tabular-nums whitespace-nowrap',
      cell: (row) => `+${Number(row.defaultMarks)} / −${Number(row.defaultNegativeMarks)}`,
    },
    {
      key: 'status',
      header: 'Status',
      cell: (row) => <Badge tone={STATUS_TONE[row.status]}>{titleCase(row.status)}</Badge>,
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      className: 'text-right',
      cell: (row) => {
        const items = rowActions(row);
        return items.length ? (
          // Keep the row's preview click from firing when opening the menu.
          <span onClick={(e) => e.stopPropagation()}>
            <Menu
              items={items}
              trigger={
                <Button
                  variant="ghost"
                  size="sm"
                  iconOnly
                  aria-label="Actions for question"
                  icon={<MoreHorizontal className="h-4 w-4" />}
                />
              }
            />
          </span>
        ) : null;
      },
    },
  ];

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
              <Button
                variant="secondary"
                icon={<FileArchive className="h-4 w-4" />}
                onClick={() => setImportOpen(true)}
              >
                Import ZIP
              </Button>
            ) : null}
            {can('question.create') ? (
              <Button
                variant="gradient"
                icon={<Plus className="h-4 w-4" />}
                onClick={() => setEditor({})}
              >
                New question
              </Button>
            ) : null}
          </div>
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          label="Total questions"
          value={stats.data?.total ?? '—'}
          icon={<BookOpen className="h-4 w-4" />}
        />
        <StatCard
          label="Active"
          value={stats.data ? countOf('ACTIVE') : '—'}
          hint="Usable in exams"
          icon={<CheckCircle2 className="h-4 w-4" />}
        />
        <StatCard
          label="Drafts"
          value={stats.data ? countOf('DRAFT') : '—'}
          hint="Awaiting approval"
          icon={<FilePen className="h-4 w-4" />}
        />
        <StatCard
          label="Retired"
          value={stats.data ? countOf('RETIRED') : '—'}
          icon={<Archive className="h-4 w-4" />}
        />
      </div>

      {actionError ? (
        <div className="mb-4">
          <Alert tone="danger">{actionError}</Alert>
        </div>
      ) : null}

      <DataTable
        columns={columns}
        rows={list.data?.data}
        rowKey={(row) => row.id}
        loading={list.isLoading}
        error={list.isError ? 'Could not load questions. Check the server connection.' : null}
        onRowClick={setPreviewing}
        search={{
          value: search,
          onChange: filter(setSearch),
          placeholder: 'Words in the question or options',
        }}
        toolbar={
          <>
            <FilterSelect label="Subject" value={subjectId} onChange={filter(setSubjectId)}>
              <option value="">All subjects</option>
              {subjects.data?.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} · {s.name}
                </option>
              ))}
            </FilterSelect>
            <FilterSelect label="Difficulty" value={difficulty} onChange={filter(setDifficulty)}>
              <option value="">Any difficulty</option>
              <option value="EASY">Easy</option>
              <option value="MEDIUM">Medium</option>
              <option value="HARD">Hard</option>
            </FilterSelect>
            <FilterSelect label="Status" value={status} onChange={filter(setStatus)}>
              <option value="">Any status</option>
              <option value="DRAFT">Draft</option>
              <option value="ACTIVE">Active</option>
              <option value="RETIRED">Retired</option>
            </FilterSelect>
          </>
        }
        empty={{
          icon: <BookOpen className="h-6 w-6" />,
          title: 'No questions found',
          hint: filtered
            ? 'Nothing matches these filters.'
            : 'Create a question or import a ZIP to get started.',
        }}
        pagination={
          total > PAGE_SIZE ? { page, limit: PAGE_SIZE, total, onPageChange: setPage } : undefined
        }
      />

      <QuestionPreview row={previewing} onClose={() => setPreviewing(null)} />

      {editor ? (
        <QuestionEditorDialog questionId={editor.id} onClose={() => setEditor(null)} />
      ) : null}
      {importOpen ? <QuestionImportDialog onClose={() => setImportOpen(false)} /> : null}
    </>
  );
}

function QuestionPreview({ row, onClose }: { row: QuestionListRow | null; onClose: () => void }) {
  const detail = useQuery({
    queryKey: ['question', row?.id],
    queryFn: () => questions.get(row!.id),
    enabled: Boolean(row),
  });

  return (
    <Drawer
      open={Boolean(row)}
      onOpenChange={(o) => (o ? undefined : onClose())}
      title="Question preview"
      description={row ? `${row.subject.name} · ${titleCase(row.difficulty)}` : undefined}
      widthClass="w-full max-w-xl"
    >
      {!row ? null : detail.isLoading ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : detail.data ? (
        <div className="flex flex-col gap-5">
          <div className="text-ink text-[15px] leading-relaxed">
            <RichText text={detail.data.body} />
          </div>
          <ol className="flex flex-col gap-2">
            {detail.data.options.map((o, i) => (
              <li
                key={o.id}
                className={cn(
                  'rounded-control flex items-start gap-3 border px-3 py-2.5 text-sm',
                  o.isCorrect ? 'border-success/40 bg-success-subtle' : 'border-border',
                )}
              >
                <span
                  className={cn(
                    'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold',
                    o.isCorrect ? 'bg-success text-white' : 'bg-surface-sunken text-ink-muted',
                  )}
                >
                  {String.fromCharCode(65 + i)}
                </span>
                <span className="min-w-0 flex-1">
                  <RichText text={o.body} />
                </span>
              </li>
            ))}
          </ol>
          {detail.data.explanation ? (
            <div className="border-border border-t pt-4">
              <p className="text-ink-subtle mb-1 text-xs font-semibold tracking-wide uppercase">
                Explanation
              </p>
              <RichText text={detail.data.explanation} />
            </div>
          ) : null}
        </div>
      ) : (
        <Alert tone="danger">That question could not be loaded.</Alert>
      )}
    </Drawer>
  );
}
