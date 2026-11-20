import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import { SystemPage } from './SystemPage';
import { SebPanel } from '../../exams/SebPanel';
import { SebCheckPage } from '../../seb/SebCheckPage';

const health = vi.fn();
const network = vi.fn();
const backups = vi.fn();
const createBackup = vi.fn();
const restore = vi.fn();
const sebInfo = vi.fn();
const setKeys = vi.fn();
const downloadConfig = vi.fn();
const probe = vi.fn();
const saveBlob = vi.fn();

vi.mock('../../../lib/api', async (orig) => {
  const real = await orig<typeof import('../../../lib/api')>();
  return { ...real, saveBlob: (...a: unknown[]) => saveBlob(...a) };
});

vi.mock('../../../lib/endpoints', () => ({
  system: {
    health: (...a: unknown[]) => health(...a),
    network: (...a: unknown[]) => network(...a),
    backups: (...a: unknown[]) => backups(...a),
    createBackup: (...a: unknown[]) => createBackup(...a),
    restore: (...a: unknown[]) => restore(...a),
    downloadBackup: vi.fn(),
  },
  seb: {
    info: (...a: unknown[]) => sebInfo(...a),
    setKeys: (...a: unknown[]) => setKeys(...a),
    downloadConfig: (...a: unknown[]) => downloadConfig(...a),
    probe: (...a: unknown[]) => probe(...a),
  },
}));

function wrap(ui: React.ReactElement, path = '/', route = '*') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path={route} element={ui} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const HEALTH = {
  ok: false,
  uptimeSec: 100,
  node: 'v22',
  database: { ok: true, latencyMs: 3 },
  disks: { backups: { path: '/b', freeGb: 120, totalGb: 500, usedPct: 76 }, uploads: null },
  sessionsInProgress: 4,
  lastBackup: { at: new Date().toISOString(), kind: 'NIGHTLY', ageHours: 30 },
  warnings: ['The last backup is 30 hours old.'],
};
const BACKUP = {
  id: '5',
  kind: 'NIGHTLY' as const,
  fileName: 'exam_portal_20261120T020000Z_NIGHTLY.dump',
  sizeBytes: 2_500_000,
  createdAt: new Date().toISOString(),
  exists: true,
};

describe('system page', () => {
  beforeEach(() => {
    for (const m of [health, network, backups, createBackup, restore]) m.mockReset();
    health.mockResolvedValue(HEALTH);
    network.mockResolvedValue({
      interfaces: [{ name: 'eth0', address: '192.168.1.100', netmask: '255.255.255.0', mac: 'aa' }],
      studentUrl: 'http://192.168.1.100:3000',
      checks: [
        { level: 'ok', message: 'PUBLIC_HOST 192.168.1.100 is an address of this machine.' },
        { level: 'error', message: 'SERVER_BIND_IP is the loopback address.' },
      ],
    });
    backups.mockResolvedValue([BACKUP]);
  });

  it('states health warnings in words rather than leaving the admin to read numbers', async () => {
    wrap(<SystemPage />);
    expect(await screen.findByText('The last backup is 30 hours old.')).toBeInTheDocument();
    expect(screen.getByText('Needs attention')).toBeInTheDocument();
    expect(screen.getByText('4')).toBeInTheDocument(); // students sitting
  });

  it('shows the address students open and each network check with its severity', async () => {
    wrap(<SystemPage />);
    expect(await screen.findByText('http://192.168.1.100:3000')).toBeInTheDocument();
    expect(screen.getByText('SERVER_BIND_IP is the loopback address.')).toBeInTheDocument();
    expect(screen.getByText('Fix')).toBeInTheDocument();
    expect(screen.getByText('OK')).toBeInTheDocument();
  });

  it('takes a backup on request', async () => {
    const user = userEvent.setup();
    createBackup.mockResolvedValue({
      ...BACKUP,
      id: '6',
      kind: 'MANUAL',
      fileName: 'exam_portal_x_MANUAL.dump',
    });
    wrap(<SystemPage />);
    await user.click(await screen.findByRole('button', { name: 'Back up now' }));
    expect(
      await screen.findByText(/Backup written: exam_portal_x_MANUAL.dump/),
    ).toBeInTheDocument();
  });

  it('will not restore until RESTORE is typed exactly', async () => {
    const user = userEvent.setup();
    restore.mockResolvedValue({
      restored: BACKUP.fileName,
      safetyBackup: 'exam_portal_s_PRE_RESTORE.dump',
    });
    wrap(<SystemPage />);
    await user.click(await screen.findByRole('button', { name: 'Restore…' }));

    const dialog = await screen.findByRole('dialog', { name: 'Restore backup' });
    expect(within(dialog).getByText(/replaces every record in the system/)).toBeInTheDocument();
    const go = within(dialog).getByRole('button', { name: 'Restore' });
    expect(go).toBeDisabled();

    for (const wrong of ['restore', 'RESTOR', 'yes']) {
      await user.clear(within(dialog).getByLabelText(/Type RESTORE/));
      await user.type(within(dialog).getByLabelText(/Type RESTORE/), wrong);
      expect(go).toBeDisabled();
    }

    await user.clear(within(dialog).getByLabelText(/Type RESTORE/));
    await user.type(within(dialog).getByLabelText(/Type RESTORE/), 'RESTORE');
    expect(go).toBeEnabled();
    await user.click(go);

    await waitFor(() => expect(restore).toHaveBeenCalledWith('5', 'RESTORE'));
    expect(await within(dialog).findByText(/exam_portal_s_PRE_RESTORE.dump/)).toBeInTheDocument();
  });

  it('marks a backup whose file has gone missing, and cannot restore it', async () => {
    backups.mockResolvedValue([{ ...BACKUP, exists: false }]);
    wrap(<SystemPage />);
    expect(await screen.findByText('File missing')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Restore…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Download' })).toBeDisabled();
  });

  it("shows the server's refusal when a restore is not allowed", async () => {
    const user = userEvent.setup();
    const { ApiError } = await import('../../../lib/api');
    restore.mockRejectedValue(
      new ApiError('CONFLICT', '3 students are sitting an exam right now.', 409),
    );
    wrap(<SystemPage />);
    await user.click(await screen.findByRole('button', { name: 'Restore…' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Type RESTORE/), 'RESTORE');
    await user.click(within(dialog).getByRole('button', { name: 'Restore' }));
    expect(
      await within(dialog).findByText('3 students are sitting an exam right now.'),
    ).toBeInTheDocument();
  });
});

describe('Safe Exam Browser panel', () => {
  const KEY = 'a'.repeat(64);

  beforeEach(() => {
    for (const m of [sebInfo, setKeys, downloadConfig, saveBlob]) m.mockReset();
    sebInfo.mockResolvedValue({
      requireSeb: true,
      configKey: null,
      browserExamKeys: [],
      startUrl: 'http://192.168.1.100:3000/student/login',
      probeUrl: 'http://192.168.1.100:3000/seb-check/7',
      warnings: [
        'This exam requires Safe Exam Browser but has no key. Until you add one, every student is refused.',
      ],
    });
  });

  it('warns when the exam has no key and shows the address to test', async () => {
    wrap(<SebPanel examId="7" requireSeb />);
    expect(await screen.findByText(/has no key/)).toBeInTheDocument();
    expect(screen.getByText('http://192.168.1.100:3000/seb-check/7')).toBeInTheDocument();
  });

  it('refuses a key that is not 64 hex characters, and saves a valid one', async () => {
    const user = userEvent.setup();
    setKeys.mockResolvedValue({ configKey: KEY, browserExamKeys: [] });
    wrap(<SebPanel examId="7" requireSeb />);
    const field = await screen.findByLabelText('Config Key');

    await user.type(field, 'not-a-key');
    expect(screen.getByText('A key is 64 hexadecimal characters')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save keys' })).toBeDisabled();

    await user.clear(field);
    await user.type(field, KEY);
    const save = screen.getByRole('button', { name: 'Save keys' });
    expect(save).toBeEnabled();
    await user.click(save);
    await waitFor(() =>
      expect(setKeys).toHaveBeenCalledWith('7', { configKey: KEY, browserExamKeys: [] }),
    );
  });

  it('needs a quit password of at least eight characters before it will download', async () => {
    const user = userEvent.setup();
    downloadConfig.mockResolvedValue({ blob: new Blob(['x']), fileName: 'Mock.seb' });
    wrap(<SebPanel examId="7" requireSeb />);
    const button = await screen.findByRole('button', { name: 'Download .seb' });
    expect(button).toBeDisabled();

    await user.type(screen.getByLabelText('Quit password'), 'short');
    expect(button).toBeDisabled();
    await user.type(screen.getByLabelText('Quit password'), 'er-password');
    expect(button).toBeEnabled();
    await user.click(button);

    await waitFor(() => expect(downloadConfig).toHaveBeenCalledWith('7', 'shorter-password'));
    await waitFor(() => expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), 'Mock.seb'));
  });

  it('says why the Config Key must come from SEB rather than from this system', async () => {
    wrap(<SebPanel examId="7" requireSeb />);
    expect(await screen.findByText(/cannot be computed here/)).toBeInTheDocument();
  });
});

describe('SEB check page', () => {
  beforeEach(() => {
    probe.mockReset();
  });
  const open = () => wrap(<SebCheckPage />, '/seb-check/7', '/seb-check/:examId');

  it('confirms a verified browser and how it was verified', async () => {
    probe.mockResolvedValue({
      sebRequired: true,
      keysConfigured: true,
      verdict: 'OK',
      via: 'configKey',
      urlSeen: 'http://h:3000/api/v1/seb/probe?examId=7',
    });
    open();
    expect(await screen.findByText('Safe Exam Browser verified')).toBeInTheDocument();
    expect(screen.getByText(/Verified using the Config Key/)).toBeInTheDocument();
  });

  it.each([
    ['MISSING_HEADERS', 'No Safe Exam Browser signal received'],
    ['KEY_MISMATCH', 'Safe Exam Browser did not match'],
    ['NOT_CONFIGURED', 'This exam has no key yet'],
  ] as const)('explains %s', async (verdict, title) => {
    probe.mockResolvedValue({
      sebRequired: true,
      keysConfigured: verdict !== 'NOT_CONFIGURED',
      verdict,
      via: null,
      urlSeen: 'http://h:3000/x',
    });
    open();
    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(screen.queryByText('Safe Exam Browser verified')).not.toBeInTheDocument();
  });

  it('shows the address the server saw, so a proxy rewrite is obvious', async () => {
    probe.mockResolvedValue({
      sebRequired: true,
      keysConfigured: true,
      verdict: 'KEY_MISMATCH',
      via: null,
      urlSeen: 'http://192.168.1.100/api/v1/seb/probe?examId=7',
    });
    open();
    expect(
      await screen.findByText('http://192.168.1.100/api/v1/seb/probe?examId=7'),
    ).toBeInTheDocument();
  });

  it('reports a failure to check rather than a false pass', async () => {
    // The server cannot be reached at all, so the request itself blows up.
    probe.mockImplementation(() => {
      throw new TypeError('Failed to fetch');
    });
    open();
    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not check this exam/);
    expect(screen.queryByText('Safe Exam Browser verified')).not.toBeInTheDocument();
  });
});
