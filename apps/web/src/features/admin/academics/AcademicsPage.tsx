import { useQuery } from '@tanstack/react-query';
import { BookOpen, Layers, School } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { DataTable, PageHeader, TabPanel, Tabs } from '../../../components/ui';
import { academics } from '../../../lib/endpoints';

const TABS = ['classes', 'batches', 'subjects'] as const;
type Tab = (typeof TABS)[number];

export function AcademicsPage() {
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const tab: Tab = (TABS as readonly string[]).includes(raw ?? '') ? (raw as Tab) : 'classes';

  const classes = useQuery({ queryKey: ['classes'], queryFn: academics.classes });
  const batches = useQuery({ queryKey: ['batches'], queryFn: () => academics.batches() });
  const subjects = useQuery({ queryKey: ['subjects'], queryFn: academics.subjects });

  const count = (n?: number) =>
    n === undefined ? null : (
      <span className="bg-surface-sunken text-ink-muted rounded-full px-2 py-0.5 text-[11px] font-semibold">
        {n}
      </span>
    );

  return (
    <>
      <PageHeader
        title="Classes & Subjects"
        description="The academic structure examinations are built and assigned against."
      />

      <Tabs
        value={tab}
        onValueChange={(v) => setParams({ tab: v }, { replace: true })}
        items={[
          {
            value: 'classes',
            label: 'Classes',
            icon: <School className="h-4 w-4" />,
            badge: count(classes.data?.length),
          },
          {
            value: 'batches',
            label: 'Batches',
            icon: <Layers className="h-4 w-4" />,
            badge: count(batches.data?.length),
          },
          {
            value: 'subjects',
            label: 'Subjects',
            icon: <BookOpen className="h-4 w-4" />,
            badge: count(subjects.data?.length),
          },
        ]}
      >
        <TabPanel value="classes">
          <DataTable
            columns={[
              {
                key: 'name',
                header: 'Name',
                cell: (r) => <span className="font-medium">{r.name}</span>,
              },
              { key: 'year', header: 'Academic year', cell: (r) => r.academicYear },
              { key: 'batches', header: 'Batches', cell: (r) => r._count.batches },
              { key: 'students', header: 'Students', cell: (r) => r._count.students },
            ]}
            rows={classes.data}
            rowKey={(r) => String(r.id)}
            loading={classes.isLoading}
            empty={{
              icon: <School className="h-6 w-6" />,
              title: 'No classes yet',
              hint: 'Classes group students by year; batches divide them further.',
            }}
          />
        </TabPanel>

        <TabPanel value="batches">
          <DataTable
            columns={[
              {
                key: 'name',
                header: 'Batch',
                cell: (r) => <span className="font-medium">{r.name}</span>,
              },
              { key: 'class', header: 'Class', cell: (r) => r.class.name },
              { key: 'students', header: 'Students', cell: (r) => r._count.students },
            ]}
            rows={batches.data}
            rowKey={(r) => String(r.id)}
            loading={batches.isLoading}
            empty={{
              icon: <Layers className="h-6 w-6" />,
              title: 'No batches yet',
              hint: 'Staff are assigned to batches, not classes.',
            }}
          />
        </TabPanel>

        <TabPanel value="subjects">
          <DataTable
            columns={[
              {
                key: 'code',
                header: 'Code',
                cell: (r) => <span className="font-mono text-xs">{r.code}</span>,
              },
              {
                key: 'name',
                header: 'Name',
                cell: (r) => <span className="font-medium">{r.name}</span>,
              },
              { key: 'chapters', header: 'Chapters', cell: (r) => r._count.chapters },
              { key: 'questions', header: 'Questions', cell: (r) => r._count.questions },
            ]}
            rows={subjects.data}
            rowKey={(r) => String(r.id)}
            loading={subjects.isLoading}
            empty={{
              icon: <BookOpen className="h-6 w-6" />,
              title: 'No subjects yet',
              hint: 'Questions and exam blueprints are organised by subject.',
            }}
          />
        </TabPanel>
      </Tabs>
    </>
  );
}
