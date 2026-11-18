import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { ROLE_HOME_ROUTE, type UserRole } from '@exam/shared';
import { Alert, Button, TextField } from '../../components/ui';
import { ApiError } from '../../lib/api';
import { useLogin, useSession } from './useAuth';

interface LoginPageProps {
  role: UserRole;
  title: string;
  subtitle: string;
}

/**
 * One component, three routes. The role is baked into the endpoint rather than
 * posted as a field, so a correct admin password typed at the student portal
 * reaches the student endpoint and is recorded as a security event.
 */
export function LoginPage({ role, title, subtitle }: LoginPageProps) {
  const navigate = useNavigate();
  const { user, isLoading } = useSession();
  const login = useLogin(role);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  if (!isLoading && user) {
    const home = user.mustChangePassword ? '/change-password' : ROLE_HOME_ROUTE[user.role];
    return <Navigate to={home} replace />;
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    login.mutate(
      { username: username.trim(), password },
      {
        onSuccess: (signedIn) => {
          navigate(
            signedIn.mustChangePassword ? '/change-password' : ROLE_HOME_ROUTE[signedIn.role],
            { replace: true },
          );
        },
      },
    );
  };

  const error = login.error;
  const message =
    error instanceof ApiError ? error.message : error ? 'Could not reach the server.' : null;

  return (
    <main className="flex min-h-full items-center justify-center px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <h1 className="text-ink text-xl font-semibold">{title}</h1>
          <p className="text-ink-muted mt-1 text-sm">{subtitle}</p>
        </div>

        <form
          onSubmit={onSubmit}
          className="rounded-card border-border bg-surface flex flex-col gap-4 border p-6"
        >
          {message ? <Alert tone="danger">{message}</Alert> : null}

          <TextField
            label="Username"
            name="username"
            autoComplete="username"
            autoFocus
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />

          <TextField
            label="Password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />

          <Button type="submit" size="lg" loading={login.isPending}>
            Sign in
          </Button>
        </form>

        <p className="text-ink-subtle mt-4 text-center text-xs">
          Forgotten your password? Contact your examination administrator — passwords cannot be
          reset by email on this system.
        </p>
      </div>
    </main>
  );
}

export const AdminLoginPage = () => (
  <LoginPage role="ADMIN" title="Administrator Sign In" subtitle="Examination Portal" />
);

export const StaffLoginPage = () => (
  <LoginPage role="STAFF" title="Staff Sign In" subtitle="Examination Portal" />
);

export const StudentLoginPage = () => (
  <LoginPage role="STUDENT" title="Student Sign In" subtitle="Examination Portal" />
);
