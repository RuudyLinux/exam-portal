import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Badge, Button, Card, CardHeader, TextField } from '../../components/ui';
import { ApiError, saveBlob } from '../../lib/api';
import { seb } from '../../lib/endpoints';

const errText = (e: unknown): string | null =>
  e instanceof ApiError ? e.message : e ? 'Something went wrong.' : null;

const KEY = /^[0-9a-f]{64}$/i;

/**
 * Safe Exam Browser setup for one exam (Admin only). The order of the steps is
 * the point: the key must come from SEB's own tooling, because the server cannot
 * compute it, and the probe on a real lab machine is what proves the whole chain.
 */
export function SebPanel({ examId, requireSeb }: { examId: string; requireSeb: boolean }) {
  const queryClient = useQueryClient();
  const info = useQuery({ queryKey: ['seb', examId], queryFn: () => seb.info(examId) });
  const [configKey, setConfigKey] = useState<string | null>(null);
  const [bekText, setBekText] = useState<string | null>(null);
  const [quitPassword, setQuitPassword] = useState('');

  const data = info.data;
  const keyValue = configKey ?? data?.configKey ?? '';
  const bekValue = bekText ?? (data?.browserExamKeys ?? []).join('\n');
  const beks = bekValue.split(/\s+/).filter(Boolean);
  const badKey = keyValue !== '' && !KEY.test(keyValue.trim());
  const badBek = beks.some((b) => !KEY.test(b));

  const save = useMutation({
    mutationFn: () =>
      seb.setKeys(examId, {
        configKey: keyValue.trim() === '' ? null : keyValue.trim(),
        browserExamKeys: beks,
      }),
    onSuccess: () => {
      setConfigKey(null);
      setBekText(null);
      void queryClient.invalidateQueries({ queryKey: ['seb', examId] });
    },
  });
  const download = useMutation({
    mutationFn: async () => {
      const { blob, fileName } = await seb.downloadConfig(examId, quitPassword);
      saveBlob(blob, fileName ?? 'exam.seb');
    },
  });

  return (
    <Card>
      <CardHeader
        title="Safe Exam Browser"
        action={
          <Badge tone={requireSeb ? 'info' : 'neutral'}>
            {requireSeb ? 'Required for this exam' : 'Not required'}
          </Badge>
        }
      />
      <div className="flex flex-col gap-5 p-5">
        {data?.warnings.map((w) => (
          <Alert key={w} tone="warning">
            {w}
          </Alert>
        ))}

        <ol className="text-ink flex list-decimal flex-col gap-5 pl-5 text-sm">
          <li>
            <p className="font-medium">Generate the settings file</p>
            <p className="text-ink-muted mt-1">
              Opens at <span className="font-mono text-xs">{data?.startUrl ?? '…'}</span>. The quit
              password is the invigilator&apos;s; only its hash goes in the file.
            </p>
            <div className="mt-2 flex max-w-md items-end gap-2">
              <div className="flex-1">
                <TextField
                  label="Quit password"
                  type="password"
                  autoComplete="new-password"
                  value={quitPassword}
                  onChange={(e) => setQuitPassword(e.target.value)}
                  hint="At least 8 characters"
                />
              </div>
              <Button
                loading={download.isPending}
                disabled={quitPassword.length < 8}
                onClick={() => download.mutate()}
              >
                Download .seb
              </Button>
            </div>
            {errText(download.error) ? (
              <div className="mt-2">
                <Alert tone="danger">{errText(download.error)}</Alert>
              </div>
            ) : null}
          </li>

          <li>
            <p className="font-medium">
              Review it in SEB&apos;s Config Tool and copy the Config Key
            </p>
            <p className="text-ink-muted mt-1">
              The file was generated without a real SEB to test against, so check its settings in
              the Config Tool. The Config Key it shows cannot be computed here: SEB hashes the
              complete settings including its defaults.
            </p>
          </li>

          <li>
            <p className="font-medium">Enter the keys</p>
            <div className="mt-2 grid max-w-2xl grid-cols-1 gap-3">
              <TextField
                label="Config Key"
                value={keyValue}
                error={badKey ? 'A key is 64 hexadecimal characters' : undefined}
                onChange={(e) => setConfigKey(e.target.value)}
                className="font-mono"
              />
              <div className="flex flex-col gap-1.5">
                <label htmlFor="bek" className="text-ink text-sm font-medium">
                  Browser Exam Keys (optional, one per line)
                </label>
                <textarea
                  id="bek"
                  rows={3}
                  value={bekValue}
                  onChange={(e) => setBekText(e.target.value)}
                  className="rounded-control border-border bg-surface text-ink w-full border p-2 font-mono text-xs"
                />
                {badBek ? (
                  <p className="text-danger text-sm">Each key is 64 hexadecimal characters</p>
                ) : null}
              </div>
            </div>
            {errText(save.error) ? (
              <div className="mt-2">
                <Alert tone="danger">{errText(save.error)}</Alert>
              </div>
            ) : null}
            <div className="mt-3">
              <Button
                loading={save.isPending}
                disabled={badKey || badBek}
                onClick={() => save.mutate()}
              >
                Save keys
              </Button>
            </div>
          </li>

          <li>
            <p className="font-medium">Test on a real lab machine, inside SEB</p>
            <p className="text-ink-muted mt-1">
              Open this address in SEB using the real file. It must say{' '}
              <em>Safe Exam Browser verified</em>.
            </p>
            <p className="mt-1 font-mono text-xs break-all">{data?.probeUrl ?? '…'}</p>
          </li>
        </ol>
      </div>
    </Card>
  );
}
