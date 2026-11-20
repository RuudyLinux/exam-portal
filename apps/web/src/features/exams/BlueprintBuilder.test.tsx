import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { BlueprintBuilder, blankRule, rulesToPayload, type RuleDraft } from './BlueprintBuilder';

const checkRules = vi.fn();

vi.mock('../../lib/endpoints', () => ({
  academics: { subjects: () => Promise.resolve([{ id: 1, code: 'PHY', name: 'Physics' }]) },
  allChapters: () =>
    Promise.resolve([
      { id: 10, subjectId: 1, name: 'Kinematics', sortOrder: 0 },
      { id: 11, subjectId: 2, name: 'Organic', sortOrder: 0 },
    ]),
  exams: { checkRules: (...a: unknown[]) => checkRules(...a) },
}));

function renderBuilder(
  initial: RuleDraft[],
  onChange: (rows: RuleDraft[]) => void = () => undefined,
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <BlueprintBuilder rows={initial} onChange={onChange} defaultMarks={4} />
    </QueryClientProvider>,
  );
}

describe('rulesToPayload', () => {
  it('returns null until every rule has a subject and a valid count', () => {
    expect(rulesToPayload([blankRule()])).toBeNull();
    expect(rulesToPayload([{ ...blankRule(), subjectId: '1', questionCount: '0' }])).toBeNull();
    expect(rulesToPayload([{ ...blankRule(), subjectId: '1', questionCount: '2.5' }])).toBeNull();
  });

  it('converts blanks to null and strings to numbers', () => {
    expect(
      rulesToPayload([
        {
          ...blankRule(),
          subjectId: '1',
          questionCount: '8',
          difficulty: 'EASY',
          marksOverride: '2',
        },
      ]),
    ).toEqual([
      {
        subjectId: 1,
        chapterId: null,
        difficulty: 'EASY',
        questionCount: 8,
        marksOverride: 2,
        negativeOverride: null,
      },
    ]);
  });

  it('keeps an explicit zero negative mark, which is different from "use the default"', () => {
    const [rule] = rulesToPayload([{ ...blankRule(), subjectId: '1', negativeOverride: '0' }])!;
    expect(rule!.negativeOverride).toBe(0);
  });
});

describe('BlueprintBuilder', () => {
  beforeEach(() => checkRules.mockReset());

  it('shows the exact shortfall from the live check', async () => {
    checkRules.mockResolvedValue({
      feasible: false,
      totalQuestions: 50,
      totalMarks: 200,
      rules: [
        {
          index: 0,
          requested: 50,
          available: 12,
          assigned: 12,
          ok: false,
          message: 'Rule 1 · Physics: wants 50, but only 12 active questions match.',
        },
      ],
    });
    renderBuilder([{ ...blankRule(), subjectId: '1', questionCount: '50' }]);

    expect(
      await screen.findByText(/wants 50, but only 12 active questions match/),
    ).toBeInTheDocument();
    expect(screen.getByText(/12 available/)).toBeInTheDocument();
    expect(screen.queryByText(/can build this paper/)).not.toBeInTheDocument();
  });

  it('confirms when the bank can build the paper', async () => {
    checkRules.mockResolvedValue({
      feasible: true,
      totalQuestions: 10,
      totalMarks: 40,
      rules: [{ index: 0, requested: 10, available: 30, assigned: 10, ok: true, message: null }],
    });
    renderBuilder([{ ...blankRule(), subjectId: '1' }]);

    expect(await screen.findByText(/The question bank can build this paper/)).toBeInTheDocument();
    expect(screen.getByText('40')).toBeInTheDocument();
  });

  it('does not call the server while a rule is incomplete', async () => {
    renderBuilder([blankRule()]);
    expect(screen.getByText(/Complete every rule/)).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 500));
    expect(checkRules).not.toHaveBeenCalled();
  });

  it('limits chapters to the chosen subject', async () => {
    checkRules.mockResolvedValue({ feasible: true, totalQuestions: 1, totalMarks: 4, rules: [] });
    renderBuilder([{ ...blankRule(), subjectId: '1', chapterId: '10' }]);

    await waitFor(() =>
      expect(screen.getByRole('option', { name: 'Kinematics' })).toBeInTheDocument(),
    );
    expect(screen.queryByRole('option', { name: 'Organic' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Rule 1 chapter')).toHaveValue('10');
  });

  it('clears the chapter when the subject changes', async () => {
    checkRules.mockResolvedValue({ feasible: true, totalQuestions: 1, totalMarks: 4, rules: [] });
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderBuilder([{ ...blankRule(), subjectId: '1', chapterId: '10' }], onChange);

    await user.selectOptions(screen.getByLabelText('Rule 1 subject'), '');
    expect(onChange).toHaveBeenCalledWith([
      expect.objectContaining({ subjectId: '', chapterId: '' }),
    ]);
  });

  it('adds a rule, and will not remove the last one', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderBuilder([blankRule()], onChange);

    expect(screen.getByRole('button', { name: 'Remove rule 1' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Add rule' }));
    expect(onChange).toHaveBeenCalledWith([expect.anything(), expect.anything()]);
  });

  it('removes a rule when there is more than one', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderBuilder(
      [
        { ...blankRule(), subjectId: '1' },
        { ...blankRule(), subjectId: '1', questionCount: '3' },
      ],
      onChange,
    );

    await user.click(screen.getByRole('button', { name: 'Remove rule 1' }));
    expect(onChange).toHaveBeenCalledWith([expect.objectContaining({ questionCount: '3' })]);
  });
});
