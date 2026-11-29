import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  Dialog,
  EmptyState,
  PageHeader,
  StatCard,
  Table,
  Td,
  TextField,
  Th,
} from '../../../components/ui';
import { Archive, HeartPulse, Network } from 'lucide-react';
import { ApiError, saveBlob } from '../../../lib/api';
import { system, type BackupRow, type NetCheck } from '../../../lib/endpoints';
import { hasPermission, useSession } from '../../auth/useAuth';
import { PublicationPolicyCard } from '../../exams/PublicationPolicyCard';

const errText = (e: unknown): string | null =>
  e instanceof ApiError ? e.message : e ? 'Something went wrong.' : null;

const LEVEL_TONE = { ok: 'success', info: 'info', warn: 'warning', error: 'danger' } as const;
const LEVEL_LABEL = { ok: 'OK', info: 'Note', warn: 'Check', error: 'Fix' } as const;

const KIND_LABEL: Record<BackupRow['kind'], string> = {
  MANUAL: 'Manual',
  NIGHTLY: 'Nightly',
  PRE_EXAM: 'Before exam',
  PRE_RESTORE: 'Before restore',
};

const size = (b: number | null): string =>
  b === null
    ? '—'
    : b > 1024 * 1024
      ? `${(b / 1024 / 1024).toFixed(1)} MB`
      : `${Math.max(1, Math.round(b / 1024))} KB`;

export function SystemPage() {
  const { user } = useSession();
  const canPublish = user?.role === 'ADMIN' && hasPermission(user, 'exam.publish');
  return (
    <>
      <PageHeader
        title="System"
        description="Server health, the network address students use, backups and publication approval."
      />
      <div className="flex flex-col gap-5">
        <HealthCard />
        <NetworkCard />
        <BackupsCard />
        {canPublish ? <PublicationPolicyCard /> : null}
      </div>
    </>
  );
}

function HealthCard() {
  const q = useQuery({
    queryKey: ['system-health'],
    queryFn: system.health,
    refetchInterval: 30_000,
  });
  const h = q.data;
  return (
    <Card>
      <CardHeader
        icon={<HeartPulse className="h-4 w-4" />}
        title="Health"
        action={
          h ? (
            <Badge tone={h.ok ? 'success' : 'warning'}>
              {h.ok ? 'All good' : 'Needs attention'}
            </Badge>
          ) : undefined
        }
      />
      <div className="flex flex-col gap-4 p-5">
        {!h ? (
          <p className="text-ink-muted text-sm">Loading…</p>
        ) : (
          <>
            {h.warnings.map((w) => (
              <Alert key={w} tone="warning">
                {w}
              </Alert>
            ))}
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <StatCard
                label="Database"
                value={h.database.ok ? 'Up' : 'Down'}
                hint={`${h.database.latencyMs} ms`}
              />
              <StatCard label="Students sitting" value={h.sessionsInProgress} />
              <StatCard
                label="Backup disk free"
                value={h.disks.backups ? `${h.disks.backups.freeGb} GB` : '—'}
                hint={h.disks.backups ? `${h.disks.backups.usedPct}% used` : undefined}
              />
              <StatCard
                label="Last backup"
                value={h.lastBackup ? `${h.lastBackup.ageHours} h ago` : 'Never'}
                hint={h.lastBackup ? KIND_LABEL[h.lastBackup.kind as BackupRow['kind']] : undefined}
              />
            </div>
          </>
        )}
      </div>
    </Card>
  );
}

function NetworkCard() {
  const q = useQuery({ queryKey: ['system-network'], queryFn: system.network });
  const n = q.data;
  return (
    <Card>
      <CardHeader icon={<Network className="h-4 w-4" />} title="Network" />
      <div className="flex flex-col gap-4 p-5">
        {!n ? (
          <p className="text-ink-muted text-sm">Loading…</p>
        ) : (
          <>
            <div>
              <p className="text-ink-subtle text-xs uppercase">Students open</p>
              <p className="text-ink font-mono text-lg">{n.studentUrl}</p>
            </div>
            <ul className="flex flex-col gap-2">
              {n.checks.map((c: NetCheck, i) => (
                <li key={i} className="flex items-start gap-3 text-sm">
                  <Badge tone={LEVEL_TONE[c.level]}>{LEVEL_LABEL[c.level]}</Badge>
                  <span className="text-ink">{c.message}</span>
                </li>
              ))}
            </ul>
            <div>
              <p className="text-ink-subtle mb-1 text-xs uppercase">
                This machine&apos;s addresses
              </p>
              {n.interfaces.length === 0 ? (
                <p className="text-ink-muted text-sm">None found.</p>
              ) : (
                <ul className="text-sm">
                  {n.interfaces.map((i) => (
                    <li key={`${i.name}-${i.address}`} className="font-mono">
                      {i.address} <span className="text-ink-subtle">({i.name})</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <p className="text-ink-subtle text-xs">
              To change the address, edit PUBLIC_HOST and SERVER_BIND_IP in the server&apos;s .env
              and restart. The address must stay fixed: every .seb file contains it.
            </p>
          </>
        )}
      </div>
    </Card>
  );
}

function BackupsCard() {
  const queryClient = useQueryClient();
  const list = useQuery({ queryKey: ['system-backups'], queryFn: system.backups });
  const [restoring, setRestoring] = useState<BackupRow | null>(null);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['system-backups'] });
    void queryClient.invalidateQueries({ queryKey: ['system-health'] });
  };
  const create = useMutation({ mutationFn: system.createBackup, onSuccess: refresh });
  const download = useMutation({
    mutationFn: async (b: BackupRow) => {
      const { blob, fileName } = await system.downloadBackup(b.id);
      saveBlob(blob, fileName ?? b.fileName);
    },
  });

  return (
    <Card>
      <CardHeader
        icon={<Archive className="h-4 w-4" />}
        title="Backups"
        action={
          <Button size="sm" loading={create.isPending} onClick={() => create.mutate()}>
            Back up now
          </Button>
        }
      />
      <div className="flex flex-col gap-4 p-5">
        <p className="text-ink-muted text-sm">
          A backup is taken every night, and once as each exam goes live. Each is checked after it
          is written. Copy the backups folder off this machine after every exam.
        </p>
        {errText(create.error) ? <Alert tone="danger">{errText(create.error)}</Alert> : null}
        {errText(download.error) ? <Alert tone="danger">{errText(download.error)}</Alert> : null}
        {create.data ? <Alert tone="success">Backup written: {create.data.fileName}</Alert> : null}
      </div>
      {list.isLoading ? (
        <EmptyState title="Loading…" />
      ) : (list.data ?? []).length === 0 ? (
        <EmptyState title="No backups yet" hint="Press “Back up now” to take the first one." />
      ) : (
        <Table
          head={
            <tr>
              <Th>When</Th>
              <Th>Kind</Th>
              <Th>Size</Th>
              <Th>
                <span className="sr-only">Actions</span>
              </Th>
            </tr>
          }
        >
          {list.data!.map((b) => (
            <tr key={b.id}>
              <Td>
                {new Date(b.createdAt).toLocaleString()}
                <span className="text-ink-subtle block font-mono text-xs">{b.fileName}</span>
              </Td>
              <Td>
                <Badge tone={b.kind === 'NIGHTLY' ? 'neutral' : 'info'}>{KIND_LABEL[b.kind]}</Badge>
              </Td>
              <Td className="tabular-nums">
                {b.exists ? size(b.sizeBytes) : <Badge tone="danger">File missing</Badge>}
              </Td>
              <Td>
                <div className="flex justify-end gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={!b.exists}
                    onClick={() => download.mutate(b)}
                  >
                    Download
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={!b.exists}
                    onClick={() => setRestoring(b)}
                  >
                    Restore…
                  </Button>
                </div>
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {restoring ? (
        <RestoreDialog backup={restoring} onClose={() => setRestoring(null)} onDone={refresh} />
      ) : null}
    </Card>
  );
}

function RestoreDialog({
  backup,
  onClose,
  onDone,
}: {
  backup: BackupRow;
  onClose: () => void;
  onDone: () => void;
}) {
  const [confirm, setConfirm] = useState('');
  const run = useMutation({
    mutationFn: () => system.restore(backup.id, confirm),
    onSuccess: onDone,
  });

  return (
    <Dialog
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      title="Restore backup"
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {run.data ? 'Close' : 'Cancel'}
          </Button>
          {run.data ? null : (
            <Button
              variant="danger"
              loading={run.isPending}
              disabled={confirm !== 'RESTORE'}
              onClick={() => run.mutate()}
            >
              Restore
            </Button>
          )}
        </>
      }
    >
      <p className="text-ink mb-1 text-sm font-semibold">Restore this backup?</p>
      <p className="text-ink-muted text-sm">
        This <strong>replaces every record in the system</strong> with the contents of{' '}
        <span className="font-mono text-xs">{backup.fileName}</span>, taken{' '}
        {new Date(backup.createdAt).toLocaleString()}. Anything entered since then is lost. A safety
        backup of the current state is taken first, so this can be undone.
      </p>
      {run.data ? (
        <div className="mt-4">
          <Alert tone="success" title="Restored">
            Safety backup of the previous state: {run.data.safetyBackup}
          </Alert>
        </div>
      ) : (
        <div className="mt-4">
          <TextField
            label="Type RESTORE to confirm"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            autoComplete="off"
          />
        </div>
      )}
      {errText(run.error) ? (
        <div className="mt-3">
          <Alert tone="danger">{errText(run.error)}</Alert>
        </div>
      ) : null}
    </Dialog>
  );
}
