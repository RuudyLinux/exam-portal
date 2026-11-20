import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { QuestionEditorDialog } from './QuestionEditorDialog';
import { renderRichText } from '../../lib/richtext';

const create = vi.fn();

vi.mock('../../lib/endpoints', () => ({
  academics: {
    subjects: () => Promise.resolve([{ id: 1, code: 'PHY', name: 'Physics' }]),
  },
  curriculum: {
    chapters: () => Promise.resolve([]),
    topics: () => Promise.resolve([]),
  },
  questionImageUrl: (n: string) => `/img/${n}`,
  questions: {
    create: (...args: unknown[]) => create(...args),
    update: vi.fn(),
    get: vi.fn(),
    uploadImage: vi.fn(),
  },
}));

function renderEditor() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <QuestionEditorDialog onClose={() => undefined} />
    </QueryClientProvider>,
  );
}

describe('QuestionEditorDialog', () => {
  beforeEach(() => {
    create.mockReset();
    create.mockResolvedValue({});
  });

  it('previews LaTeX with the same markup the exam runner will produce', async () => {
    const user = userEvent.setup();
    renderEditor();

    const text = 'Find $x^2$ when **x = 3**';
    await user.type(screen.getByLabelText(/^question/i), text);

    const preview = screen.getByRole('complementary', { name: /preview/i });
    expect(preview.querySelector('.katex')).not.toBeNull();
    expect(preview.querySelector('strong')?.textContent).toBe('x = 3');

    // Same function, same input, same output: editor and runner cannot drift.
    const expected = document.createElement('div');
    expected.innerHTML = renderRichText(text);
    expect(within(preview).getByText('x = 3').closest('div')?.innerHTML).toBe(expected.innerHTML);
  });

  it('keeps single-answer questions to exactly one correct option', async () => {
    const user = userEvent.setup();
    renderEditor();

    await user.click(screen.getByLabelText('Option C is correct'));

    expect(screen.getByLabelText('Option C is correct')).toBeChecked();
    expect(screen.getByLabelText('Option A is correct')).not.toBeChecked();
  });

  it('allows several correct options once the type is multiple-correct', async () => {
    const user = userEvent.setup();
    renderEditor();

    await user.selectOptions(screen.getByLabelText(/^type/i), 'MULTI_CORRECT');
    await user.click(screen.getByLabelText('Option B is correct'));

    expect(screen.getByLabelText('Option A is correct')).toBeChecked();
    expect(screen.getByLabelText('Option B is correct')).toBeChecked();
  });

  it('refuses to save an invalid question and explains why', async () => {
    const user = userEvent.setup();
    renderEditor();

    await user.click(screen.getByRole('button', { name: /create draft/i }));

    expect(create).not.toHaveBeenCalled();
    expect(await screen.findByText(/question text is required/i)).toBeInTheDocument();
  });

  it('saves a valid question with a positive negative-marks value', async () => {
    const user = userEvent.setup();
    renderEditor();

    await waitFor(() => expect(screen.getByText(/PHY · Physics/)).toBeInTheDocument());
    await user.selectOptions(screen.getByLabelText(/^subject/i), '1');
    await user.type(screen.getByLabelText(/^question/i), 'What is 2 + 2?');
    await user.type(screen.getByLabelText('Option A text'), 'Three');
    await user.type(screen.getByLabelText('Option B text'), 'Four');
    await user.type(screen.getByLabelText('Option C text'), 'Five');
    await user.type(screen.getByLabelText('Option D text'), 'Six');
    await user.click(screen.getByLabelText('Option B is correct'));
    await user.click(screen.getByRole('button', { name: /create draft/i }));

    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    const body = create.mock.calls[0]![0] as { defaultNegativeMarks: string; options: unknown[] };
    expect(body.defaultNegativeMarks).toBe('1');
    expect(body.options).toHaveLength(4);
  });

  it('will not remove options below the minimum of two', async () => {
    const user = userEvent.setup();
    renderEditor();

    await user.click(screen.getByRole('button', { name: 'Remove option D' }));
    await user.click(screen.getByRole('button', { name: 'Remove option C' }));

    expect(screen.getByRole('button', { name: 'Remove option A' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Remove option B' })).toBeDisabled();
  });
});
