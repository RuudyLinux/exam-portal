import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { AuthenticatedUser } from '@exam/shared';

import { QuestionBankPage } from './QuestionBankPage';

const list = vi.fn();
const approve = vi.fn();
const get = vi.fn();

vi.mock('../../lib/endpoints', () => ({
  academics: {
    subjects: vi
      .fn()
      .mockResolvedValue([
        { id: 1, code: 'PHY', name: 'Physics', _count: { chapters: 1, questions: 1 } },
      ]),
    chapters: vi.fn().mockResolvedValue([]),
    topics: vi.fn().mockResolvedValue([]),
  },
  questions: {
    list: (p: unknown) => list(p),
    stats: vi.fn().mockResolvedValue({ total: 1, byStatus: [{ status: 'DRAFT', count: 1 }] }),
    approve: (id: string) => approve(id),
    retire: vi.fn(),
    duplicate: vi.fn(),
    remove: vi.fn(),
    get: (id: string) => get(id),
  },
  questionImageUrl: (n: string) => `/img/${n}`,
}));

const session: { user: AuthenticatedUser | null } = { user: null };
vi.mock('../auth/useAuth', () => ({
  useSession: () => ({ user: session.user, isLoading: false, isError: false }),
  hasPermission: (u: AuthenticatedUser | null, code: string) =>
    u?.permissions.includes(code) ?? false,
}));

const row = {
  id: 'q1',
  subjectId: 1,
  chapterId: null,
  topicId: null,
  type: 'SINGLE_CORRECT',
  difficulty: 'EASY',
  body: 'What is the SI unit of force?',
  defaultMarks: '4',
  defaultNegativeMarks: '1',
  status: 'DRAFT',
  version: 1,
  subject: { id: 1, code: 'PHY', name: 'Physics' },
  chapter: null,
  topic: null,
  _count: { options: 4 },
};

function wrap() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <QuestionBankPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  session.user = {
    id: '1',
    username: 'a',
    email: null,
    fullName: 'A',
    role: 'ADMIN',
    status: 'ACTIVE',
    mustChangePassword: false,
    permissions: ['question.view', 'question.create', 'question.edit', 'question.approve'],
  };
  list.mockReset();
  approve.mockReset();
  get.mockReset();
  list.mockResolvedValue({ data: [row], meta: { total: 1 } });
  approve.mockResolvedValue({});
  get.mockResolvedValue({
    ...row,
    imagePath: null,
    explanation: null,
    options: [
      // eslint-disable-next-line no-restricted-syntax -- staff-side fixture data, not an answer-key read
      { id: 'o1', body: 'Newton', imagePath: null, isCorrect: true },
      { id: 'o2', body: 'Joule', imagePath: null, isCorrect: false },
    ],
  });
});

describe('QuestionBankPage', () => {
  it('filters by subject from the table toolbar', async () => {
    wrap();
    await screen.findByText(/SI unit of force/);
    const subject = await screen.findByRole('combobox', { name: 'Subject' });
    await within(subject).findByRole('option', { name: /PHY/ });
    await userEvent.selectOptions(subject, '1');
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ subjectId: 1, page: 1 })),
    );
  });

  it('clicking a row opens a preview drawer with options', async () => {
    wrap();
    await userEvent.click(await screen.findByText(/SI unit of force/));
    const drawer = await screen.findByRole('dialog', { name: /Question preview/ });
    expect(await within(drawer).findByText('Newton')).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith('q1');
  });

  it('row actions live in a menu', async () => {
    wrap();
    await screen.findByText(/SI unit of force/);
    await userEvent.click(screen.getByRole('button', { name: 'Actions for question' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Approve' }));
    await waitFor(() => expect(approve).toHaveBeenCalledWith('q1'));
  });

  it('opens the editor as a dialog', async () => {
    wrap();
    await userEvent.click(screen.getByRole('button', { name: /New question/ }));
    expect(await screen.findByRole('dialog', { name: 'New question' })).toBeInTheDocument();
  });
});
