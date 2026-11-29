import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { ROLE_HOME_ROUTE, changePasswordSchema } from '@exam/shared';
import { KeyRound } from 'lucide-react';
import { Alert, Button, TextField } from '../../components/ui';
import { LogoMark } from '../../layouts/Sidebar';
import { rememberedPortalLogin } from './portals';
import { ApiError } from '../../lib/api';
import { useChangePassword, useSession } from './useAuth';

export function ChangePasswordPage() {
  const navigate = useNavigate();
  const { user, isLoading } = useSession();
  const change = useChangePassword();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  if (isLoading) return null;
  // No session means no role to read; go back to the portal this browser
  // last signed in through, never a fixed one.
  if (!user) return <Navigate to={rememberedPortalLogin()} replace />;

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();

    // Validated with the same schema the server uses, so the rules cannot
    // drift apart between client and API.
    const parsed = changePasswordSchema.safeParse({
      currentPassword,
      newPassword,
      confirmPassword,
    });

    if (!parsed.success) {
      const errors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.join('.') || '_';
        errors[key] ??= issue.message;
      }
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    change.mutate(parsed.data, {
      onSuccess: () => navigate(ROLE_HOME_ROUTE[user.role], { replace: true }),
    });
  };

  const error = change.error;
  const message =
    error instanceof ApiError ? error.message : error ? 'Something went wrong.' : null;

  return (
    <main className="bg-surface-muted flex min-h-full items-center justify-center px-4 py-12">
      <div className="w-full max-w-md">
        <div className="mb-6 flex flex-col items-center text-center">
          <LogoMark className="mb-5 h-11 w-11" />
          <span className="bg-brand-subtle text-brand mb-3 inline-flex h-10 w-10 items-center justify-center rounded-full">
            <KeyRound className="h-5 w-5" />
          </span>
          <h1 className="text-ink text-2xl font-extrabold tracking-tight">Choose a new password</h1>
          <p className="text-ink-muted mt-1 text-sm">
            {user.mustChangePassword
              ? 'Your account uses a temporary password. Change it to continue.'
              : 'Update the password for your account.'}
          </p>
        </div>

        <form
          onSubmit={onSubmit}
          className="rounded-card border-border bg-surface shadow-card flex flex-col gap-4 border p-6 sm:p-8"
        >
          {message ? <Alert tone="danger">{message}</Alert> : null}

          <TextField
            label="Current password"
            type="password"
            autoComplete="current-password"
            required
            value={currentPassword}
            error={fieldErrors.currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
          />

          <TextField
            label="New password"
            type="password"
            autoComplete="new-password"
            required
            hint="At least 10 characters, with an uppercase letter, a lowercase letter and a digit."
            value={newPassword}
            error={fieldErrors.newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
          />

          <TextField
            label="Confirm new password"
            type="password"
            autoComplete="new-password"
            required
            value={confirmPassword}
            error={fieldErrors.confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
          />

          <Button type="submit" size="lg" variant="gradient" loading={change.isPending}>
            Change password
          </Button>
        </form>

        <p className="text-ink-subtle mt-4 text-center text-xs">
          Changing your password signs you out of every other device.
        </p>
      </div>
    </main>
  );
}
