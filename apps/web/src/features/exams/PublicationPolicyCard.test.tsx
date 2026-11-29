import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { ApiError } from '../../lib/api';
import { PublicationPolicyCard } from './PublicationPolicyCard';

const publicationSettings = vi.fn();
const setPublicationSettings = vi.fn();
vi.mock('../../lib/endpoints', () => ({
  exams: {
    publicationSettings: () => publicationSettings(),
    setPublicationSettings: (b: unknown) => setPublicationSettings(b),
  },
}));

function wrap() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <PublicationPolicyCard />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  publicationSettings.mockReset();
  setPublicationSettings.mockReset();
});

describe('PublicationPolicyCard', () => {
  it('shows the current setting and turns it on', async () => {
    publicationSettings.mockResolvedValue({ requireSecondAdmin: false });
    setPublicationSettings.mockResolvedValue({ requireSecondAdmin: true });
    wrap();
    const sw = await screen.findByRole('switch', { name: /second administrator/i });
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'false'));
    await userEvent.click(sw);
    await waitFor(() =>
      expect(setPublicationSettings).toHaveBeenCalledWith({ requireSecondAdmin: true }),
    );
  });

  it('explains a refusal, such as having only one admin', async () => {
    publicationSettings.mockResolvedValue({ requireSecondAdmin: false });
    setPublicationSettings.mockRejectedValue(
      new ApiError('CONFLICT', 'Add a second active administrator first.', 409),
    );
    wrap();
    await userEvent.click(await screen.findByRole('switch', { name: /second administrator/i }));
    expect(await screen.findByText('Add a second active administrator first.')).toBeInTheDocument();
  });
});
