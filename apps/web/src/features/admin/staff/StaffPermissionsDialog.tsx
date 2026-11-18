import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PermissionDef } from '@exam/shared';
import { Alert, Button } from '../../../components/ui';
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Permissions for ${staffMember.user.fullName}`}
        className="rounded-card bg-surface flex max-h-[85vh] w-full max-w-2xl flex-col"
      >
        <header className="border-border border-b px-5 py-3.5">
          <h2 className="text-ink text-sm font-semibold">
            Permissions — {staffMember.user.fullName}
          </h2>
          <p className="text-ink-subtle mt-0.5 text-xs">
            These apply only within this person&rsquo;s assigned subjects and batches.
          </p>
        </header>

        <div className="flex-1 overflow-y-auto p-5">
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
                          className="mt-0.5"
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
        </div>

        <footer className="border-border flex justify-end gap-2 border-t px-5 py-3.5">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            Save permissions
          </Button>
        </footer>
      </div>
    </div>
  );
}
