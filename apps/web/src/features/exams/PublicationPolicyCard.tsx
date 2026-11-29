import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UsersRound } from 'lucide-react';

import { Alert, Card, CardHeader, Switch, toast } from '../../components/ui';
import { ApiError } from '../../lib/api';
import { exams } from '../../lib/endpoints';

export const PUBLICATION_SETTINGS_KEY = ['publication-settings'] as const;

/** Admin-only switch for the second-administrator publication rule. */
export function PublicationPolicyCard() {
  const queryClient = useQueryClient();
  const q = useQuery({ queryKey: PUBLICATION_SETTINGS_KEY, queryFn: exams.publicationSettings });
  const save = useMutation({
    mutationFn: exams.setPublicationSettings,
    onSuccess: (value) => {
      queryClient.setQueryData(PUBLICATION_SETTINGS_KEY, value);
      toast.success(
        value.requireSecondAdmin
          ? 'A second administrator must now publish exams an administrator prepared'
          : 'Administrators can publish their own exams again',
      );
    },
  });
  const on = q.data?.requireSecondAdmin ?? false;

  return (
    <Card>
      <CardHeader
        icon={<UsersRound className="h-4 w-4" />}
        title="Publication approval"
        description="Who may publish an exam an administrator prepared."
      />
      <div className="flex items-start justify-between gap-4 px-5 py-4">
        <div className="min-w-0 text-sm">
          <p className="text-ink font-medium">Require a second administrator</p>
          <p className="text-ink-muted mt-0.5">
            When on, an exam an administrator created or submitted must be published by a different
            administrator. Staff submissions are unaffected. Needs at least two active
            administrators.
          </p>
        </div>
        <Switch
          label="Require a second administrator to publish"
          checked={on}
          disabled={q.isLoading || save.isPending}
          onCheckedChange={(next) => save.mutate({ requireSecondAdmin: next })}
        />
      </div>
      {save.error ? (
        <div className="px-5 pb-4">
          <Alert tone="danger">
            {save.error instanceof ApiError ? save.error.message : 'Could not save the setting.'}
          </Alert>
        </div>
      ) : null}
    </Card>
  );
}
