import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PermissionDef } from '@exam/shared';
import { Alert, Button, Dialog } from '../../../components/ui';
import { ApiError } from '../../../lib/api';
import { rbac, staff, type StaffRow } from '../../../lib/endpoints';

/**
 * Grants permissions to one staff member.
 *
 * The list comes from the server and contains only codes that are actually
 * delegable — admin-only capabilities never appear here, so the Admin is not
 * shown a toggle that cannot do anything.
 */
export function StaffPermissionsDialog({
  staffMember,
  onClose,
}: {
  staffMember: StaffRow;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const catalog = useQuery({ queryKey: ['rbac', 'permissions'], queryFn: rbac.permissions });
  const current = useQuery({
    queryKey: ['staff', staffMember.id, 'permissions'],
    queryFn: () => staff.getPermissions(staffMember.id),
  });

  useEffect(() => {
    if (current.data) setSelected(new Set(current.data.granted));
  }, [current.data]);

  const save = useMutation({
    mutationFn: () => staff.setPermissions(staffMember.id, [...selected]),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['staff'] });
      onClose();
    },
  });

  const toggle = (code: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  };

  const byModule = new Map<string, PermissionDef[]>();
  for (const permission of catalog.data?.permissions ?? []) {
    const list = byModule.get(permission.module) ?? [];
    list.push(permission);
    byModule.set(permission.module, list);
  }

  const error = save.error;
  const message = error instanceof ApiError ? error.message : error ? 'Could not save.' : null;

  return (
    <Dialog
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={`Permissions — ${staffMember.user.fullName}`}
      description="These apply only within this person’s assigned subjects and batches."
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            Save permissions
          </Button>
        </>
      }
    >
          {message ? (
            <div className="mb-4">
              <Alert tone="danger">{message}</Alert>
            </div>
          ) : null}

          {catalog.isLoading || current.isLoading ? (
            <p className="text-ink-muted text-sm">Loading permissions…</p>
          ) : (
            <div className="flex flex-col gap-5">
              {[...byModule.entries()].map(([module, permissions]) => (
                <section key={module}>
                  <h3 className="text-ink-muted mb-2 text-xs font-semibold tracking-wide uppercase">
                    {module}
                  </h3>
                  <div className="flex flex-col gap-1.5">
                    {permissions.map((permission) => (
                      <label
                        key={permission.code}
                        className="rounded-control hover:bg-surface-muted flex cursor-pointer items-start gap-2.5 px-2 py-1.5"
                      >
                        <input
                          type="checkbox"
                          className="accent-brand mt-0.5 h-4 w-4"
                          checked={selected.has(permission.code)}
                          onChange={() => toggle(permission.code)}
                        />
                        <span>
                          <span className="text-ink block text-sm">{permission.label}</span>
                          <span className="text-ink-subtle block font-mono text-xs">
                            {permission.code}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}
    </Dialog>
  );
}
