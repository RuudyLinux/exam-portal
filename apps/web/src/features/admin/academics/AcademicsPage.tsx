import { useQuery } from '@tanstack/react-query';
import { Card, CardHeader, EmptyState, PageHeader, Table, Td, Th } from '../../../components/ui';
import { academics } from '../../../lib/endpoints';

export function AcademicsPage() {
  const classes = useQuery({ queryKey: ['classes'], queryFn: academics.classes });
  const batches = useQuery({ queryKey: ['batches'], queryFn: () => academics.batches() });
  const subjects = useQuery({ queryKey: ['subjects'], queryFn: academics.subjects });

  return (
    <>
      <PageHeader
        title="Classes & Subjects"
        description="The academic structure examinations are built and assigned against."
      />

      <div className="flex flex-col gap-5">
        <Card>
          <CardHeader title="Classes" />
          {classes.isLoading ? (
            <EmptyState title="Loading…" />
          ) : (classes.data?.length ?? 0) === 0 ? (
            <EmptyState
              title="No classes yet"
              hint="Classes group students by year; batches divide them further."
            />
          ) : (
            <Table
              head={
                <tr>
                  <Th>Name</Th>
                  <Th>Academic year</Th>
                  <Th>Batches</Th>
                  <Th>Students</Th>
                </tr>
              }
            >
              {classes.data!.map((row) => (
                <tr key={row.id}>
                  <Td>{row.name}</Td>
                  <Td>{row.academicYear}</Td>
                  <Td>{row._count.batches}</Td>
                  <Td>{row._count.students}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>

        <Card>
          <CardHeader title="Batches" />
          {batches.isLoading ? (
            <EmptyState title="Loading…" />
          ) : (batches.data?.length ?? 0) === 0 ? (
            <EmptyState title="No batches yet" hint="Staff are assigned to batches, not classes." />
          ) : (
            <Table
              head={
                <tr>
                  <Th>Batch</Th>
                  <Th>Class</Th>
                  <Th>Students</Th>
                </tr>
              }
            >
              {batches.data!.map((row) => (
                <tr key={row.id}>
                  <Td>{row.name}</Td>
                  <Td>{row.class.name}</Td>
                  <Td>{row._count.students}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>

        <Card>
          <CardHeader title="Subjects" />
          {subjects.isLoading ? (
            <EmptyState title="Loading…" />
          ) : (subjects.data?.length ?? 0) === 0 ? (
            <EmptyState
              title="No subjects yet"
              hint="Questions and exam blueprints are organised by subject."
            />
          ) : (
            <Table
              head={
                <tr>
                  <Th>Code</Th>
                  <Th>Name</Th>
                  <Th>Chapters</Th>
                  <Th>Questions</Th>
                </tr>
              }
            >
              {subjects.data!.map((row) => (
                <tr key={row.id}>
                  <Td className="font-mono text-xs">{row.code}</Td>
                  <Td>{row.name}</Td>
                  <Td>{row._count.chapters}</Td>
                  <Td>{row._count.questions}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </div>
    </>
  );
}
