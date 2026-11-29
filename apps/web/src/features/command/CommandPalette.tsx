import * as RadixDialog from '@radix-ui/react-dialog';
import { useQuery } from '@tanstack/react-query';
import { Command } from 'cmdk';
import { ClipboardList, CornerDownLeft, GraduationCap, Search } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { exams, students } from '../../lib/endpoints';
import { useDebouncedValue } from '../../lib/useDebouncedValue';
import { hasPermission, useSession } from '../auth/useAuth';
import { PORTAL_HOME, filterNav, type NavGroup, type Portal } from '../../layouts/nav';

const ITEM =
  'rounded-control text-ink flex cursor-pointer items-center gap-3 px-3 py-2.5 text-sm data-[selected=true]:bg-brand-subtle data-[selected=true]:text-brand';
const GROUP =
  '[&_[cmdk-group-heading]]:text-ink-subtle [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:uppercase';

/**
 * Jump to any page, and — for staff and admins — find exams and students by
 * name. Searches only what the signed-in user may already see: the same list
 * endpoints the pages use, which the server scopes.
 */
export function CommandPalette({
  portal,
  nav,
  open,
  onOpenChange,
}: {
  portal: Portal;
  nav: NavGroup[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { user } = useSession();
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const q = useDebouncedValue(text.trim(), 250);
  const home = PORTAL_HOME[portal];
  const staffSide = portal !== 'student';
  const ready = open && q.length >= 2;

  const canExams = staffSide && hasPermission(user, 'exam.view');
  const canStudents = staffSide && hasPermission(user, 'student.view');

  const examHits = useQuery({
    queryKey: ['palette', 'exams', q],
    queryFn: () => exams.list({ q, page: 1, limit: 5 }),
    enabled: ready && canExams,
  });
  const studentHits = useQuery({
    queryKey: ['palette', 'students', q],
    queryFn: () => students.list({ q, page: 1, limit: 5 }),
    enabled: ready && canStudents,
  });

  const go = (to: string) => {
    onOpenChange(false);
    setText('');
    navigate(to);
  };

  const needle = text.trim().toLowerCase();
  const pages = filterNav(nav, user)
    .flatMap((g) => g.items)
    .filter((i) => !needle || i.label.toLowerCase().includes(needle));
  const examRows = ready && canExams ? (examHits.data?.data ?? []) : [];
  const studentRows = ready && canStudents ? (studentHits.data?.data ?? []) : [];
  const empty = pages.length + examRows.length + studentRows.length === 0;

  return (
    <RadixDialog.Root
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) setText('');
      }}
    >
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-slate-950/40 backdrop-blur-[2px]" />
        <RadixDialog.Content
          aria-describedby={undefined}
          className="bg-surface border-border shadow-pop rounded-card fixed top-[12vh] left-1/2 z-50 w-[calc(100vw-2rem)] max-w-xl -translate-x-1/2 overflow-hidden border focus:outline-none"
        >
          <RadixDialog.Title className="sr-only">Search</RadixDialog.Title>
          <Command shouldFilter={false} label="Search" className="flex flex-col">
            <div className="border-border flex items-center gap-3 border-b px-4">
              <Search className="text-ink-subtle h-4 w-4 shrink-0" aria-hidden="true" />
              <Command.Input
                value={text}
                onValueChange={setText}
                placeholder={staffSide ? 'Search pages, exams, students…' : 'Search pages…'}
                className="text-ink placeholder:text-ink-subtle h-12 flex-1 bg-transparent text-sm outline-none"
              />
              <kbd className="border-border text-ink-subtle rounded border px-1.5 text-[10px] font-semibold">
                Esc
              </kbd>
            </div>
            <Command.List className="max-h-[60vh] overflow-y-auto p-2">
              {empty ? (
                <p className="text-ink-subtle px-3 py-8 text-center text-sm">
                  {examHits.isFetching || studentHits.isFetching ? 'Searching…' : 'Nothing found.'}
                </p>
              ) : null}

              {pages.length ? (
                <Command.Group heading="Pages" className={GROUP}>
                  {pages.map((p) => (
                    <Row
                      key={p.to}
                      value={`page:${p.to}`}
                      onSelect={() => go(p.to)}
                      icon={<p.icon className="h-4 w-4" />}
                    >
                      {p.label}
                    </Row>
                  ))}
                </Command.Group>
              ) : null}

              {examRows.length ? (
                <Command.Group heading="Exams" className={GROUP}>
                  {examRows.map((e) => (
                    <Row
                      key={e.id}
                      value={`exam:${e.id}`}
                      onSelect={() => go(`${home}/exams/${e.id}/overview`)}
                      icon={<ClipboardList className="h-4 w-4" />}
                      hint={e.status.toLowerCase()}
                    >
                      {e.name}
                    </Row>
                  ))}
                </Command.Group>
              ) : null}

              {studentRows.length ? (
                <Command.Group heading="Students" className={GROUP}>
                  {studentRows.map((s) => (
                    <Row
                      key={s.id}
                      value={`student:${s.id}`}
                      onSelect={() => go(`${home}/students?q=${encodeURIComponent(s.studentCode)}`)}
                      icon={<GraduationCap className="h-4 w-4" />}
                      hint={s.studentCode}
                    >
                      {s.user.fullName}
                    </Row>
                  ))}
                </Command.Group>
              ) : null}
            </Command.List>
          </Command>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

function Row({
  value,
  onSelect,
  icon,
  hint,
  children,
}: {
  value: string;
  onSelect: () => void;
  icon: ReactNode;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <Command.Item value={value} onSelect={onSelect} className={ITEM}>
      <span className="text-ink-subtle">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {hint ? <span className="text-ink-subtle text-xs">{hint}</span> : null}
      <CornerDownLeft
        className="text-ink-subtle h-3.5 w-3.5 opacity-0 [[data-selected=true]_&]:opacity-100"
        aria-hidden="true"
      />
    </Command.Item>
  );
}
