import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { AuthenticatedUser } from '@exam/shared';

import { PublicationQueuePage } from './PublicationQueuePage';
import { NeedsAttention } from '../dashboard/NeedsAttention';
import { ADMIN_NAV, filterNav } from '../../layouts/nav';

const list = vi.fn();
vi.mock('../../lib/endpoints', () => ({
  exams: { list: (p: unknown) => list(p) },
  securityEvents: { list: vi.fn().mockResolvedValue({ data: [], meta: { total: 0 } }) },
}));

const session: { user: AuthenticatedUser | null } = { user: null };
vi.mock('../auth/useAuth', () => ({
  useSession: () => ({ user: session.user, isLoading: false, isError: false }),
  hasPermission: (u: AuthenticatedUser | null, code: string) =>
    u?.permissions.includes(code) ?? false,
}));

const admin = (permissions: string[]): AuthenticatedUser => ({
  id: '1',
  username: 'admin',
  email: null,
  fullName: 'Asha Admin',
  role: 'ADMIN',
  status: 'ACTIVE',
  mustChangePassword: false,
  permissions,
});

const ready = {
  id: '5',
  name: 'Physics Mid-Term',
  type: 'FULL_LENGTH',
  status: 'READY_FOR_PUBLICATION',
  durationMinutes: 60,
  windowStart: new Date(Date.now() + 86_400_000).toISOString(),
  windowEnd: new Date(Date.now() + 90_000_000).toISOString(),
  totalQuestions: 50,
  totalMarks: '200',
  createdBy: { id: '2', fullName: 'Sam Staff' },
  _count: { eligibleStudents: 0 },
  pendingSubmission: {
    version: 2,
    submittedAt: new Date().toISOString(),
    submittedBy: { id: '2', fullName: 'Sam Staff' },
  },
};

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  list.mockReset();
  session.user = admin(['exam.view', 'exam.publish', 'security.view']);
});

describe('PublicationQueuePage', () => {
  it('lists submitted exams with version and submitter, linking to the hub', async () => {
    list.mockResolvedValue({ data: [ready], meta: { total: 1 } });
    wrap(<PublicationQueuePage />);
    const link = await screen.findByRole('link', { name: 'Physics Mid-Term' });
    expect(link).toHaveAttribute('href', '/admin/exams/5/overview');
    const row = link.closest('tr')!;
    expect(within(row).getByText('v2')).toBeInTheDocument();
    expect(within(row).getByText('Sam Staff')).toBeInTheDocument();
    expect(list).toHaveBeenCalledWith(expect.objectContaining({ status: 'READY_FOR_PUBLICATION' }));
  });

  it('says when nothing is waiting', async () => {
    list.mockResolvedValue({ data: [], meta: { total: 0 } });
    wrap(<PublicationQueuePage />);
    expect(await screen.findByText('Nothing awaiting publication')).toBeInTheDocument();
  });
});

describe('queue entry points', () => {
  it('sidebar shows the queue only to holders of exam.publish', () => {
    const labels = (u: AuthenticatedUser) =>
      filterNav(ADMIN_NAV, u).flatMap((g) => g.items.map((i) => i.label));
    expect(labels(admin(['exam.view', 'exam.publish']))).toContain('Publication queue');
    expect(labels(admin(['exam.view']))).not.toContain('Publication queue');
  });

  it('admin dashboard counts exams awaiting publication', async () => {
    list.mockImplementation((p: { status?: string }) =>
      Promise.resolve(
        p.status === 'READY_FOR_PUBLICATION'
          ? { data: [ready], meta: { total: 3 } }
          : { data: [], meta: { total: 0 } },
      ),
    );
    wrap(<NeedsAttention base="/admin" />);
    const item = await screen.findByRole('link', { name: /3 exams awaiting publication/ });
    expect(item).toHaveAttribute('href', '/admin/publication-queue');
  });

  it('staff dashboard lists their exams that were returned or invalidated', async () => {
    session.user = { ...admin(['exam.view', 'exam.edit']), id: '2', role: 'STAFF' };
    const draft = (id: string, name: string, outcome: string) => ({
      ...ready,
      id,
      name,
      status: 'DRAFT',
      windowStart: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      pendingSubmission: null,
      latestDecision: {
        version: 1,
        outcome,
        decidedAt: new Date().toISOString(),
        decidedBy: { id: '1', fullName: 'Asha Admin' },
      },
    });
    list.mockResolvedValue({
      data: [draft('7', 'Chemistry Quiz', 'RETURNED'), draft('8', 'Biology Test', 'INVALIDATED')],
      meta: { total: 2 },
    });
    wrap(<NeedsAttention base="/staff" />);
    const returned = await screen.findByRole('link', { name: /Chemistry Quiz was returned/ });
    expect(returned).toHaveAttribute('href', '/staff/exams/7/overview');
    expect(screen.getByRole('link', { name: /Biology Test must be resubmitted/ })).toHaveAttribute(
      'href',
      '/staff/exams/8/overview',
    );
  });
});
