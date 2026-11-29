import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { ArrowRight, Eye, EyeOff, Lock, User } from 'lucide-react';
import { ROLE_HOME_ROUTE, type UserRole } from '@exam/shared';
import { Alert, Button } from '../../components/ui';
import { CONTROL } from '../../components/ui/Field';
import { ApiError } from '../../lib/api';
import { cn } from '../../lib/cn';
import { rememberPortal } from './portals';
import { useLogin, useSession } from './useAuth';

export interface PortalBrand {
  /** Small label above the form heading, e.g. "Staff portal". */
  eyebrow: string;
  heading: string;
  /** Big statement on the brand panel. Omit for a minimal panel. */
  tagline?: ReactNode;
  subline?: string;
  identifierLabel: string;
  identifierPlaceholder?: string;
  /** Classes for the decorative brand panel (background). */
  panelClass: string;
  /** Primary button variant classes. */
  buttonClass: string;
  docTitle: string;
  /** SVG data URI for the tab icon. */
  favicon: string;
}

/** Logo mark tinted per portal, for the favicon. */
export function faviconFor(color: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="9" fill="${color}"/><path d="M8 12l8-4 8 4-8 4-8-4zM8 17l8 4 8-4M8 22l8 4 8-4" fill="none" stroke="white" stroke-width="2.4" stroke-linejoin="round"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function useDocumentBranding(title: string, favicon: string) {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = title;
    let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    const previousHref = link?.href;
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    link.href = favicon;
    return () => {
      document.title = previousTitle;
      if (link && previousHref) link.href = previousHref;
    };
  }, [title, favicon]);
}

/**
 * The shared sign-in form. Each portal wraps it with its own branding and
 * never links to, names, or switches to another portal.
 *
 * The role is baked into the endpoint rather than posted as a field, so a
 * correct admin password typed at the student portal reaches the student
 * endpoint and is recorded as a security event.
 */
export function PortalLogin({ role, brand }: { role: UserRole; brand: PortalBrand }) {
  const navigate = useNavigate();
  const { user, isLoading } = useSession();
  const login = useLogin(role);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  useDocumentBranding(brand.docTitle, brand.favicon);
  useEffect(() => rememberPortal(role), [role]);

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
    <main className="bg-surface flex min-h-full">
      <section
        aria-hidden="true"
        className={cn(
          'relative hidden w-[46%] flex-col justify-between overflow-hidden p-10 text-white md:flex lg:p-14',
          brand.panelClass,
        )}
      >
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-white/15 ring-1 ring-white/25 backdrop-blur">
            <svg
              viewBox="0 0 24 24"
              className="h-4 w-4"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
            >
              <path d="M4 7l8-4 8 4-8 4-8-4z" strokeLinejoin="round" />
              <path d="M4 12l8 4 8-4M4 17l8 4 8-4" strokeLinejoin="round" />
            </svg>
          </span>
          <span className="font-display text-base font-extrabold">Exam Portal</span>
        </div>

        {brand.tagline ? (
          <div className="relative">
            <p className="font-display text-4xl leading-[1.1] font-extrabold tracking-tight lg:text-5xl">
              {brand.tagline}
            </p>
            {brand.subline ? <p className="mt-4 max-w-sm text-white/75">{brand.subline}</p> : null}
          </div>
        ) : (
          <div />
        )}

        <p className="text-xs text-white/50">Secure on-premise examinations</p>
      </section>

      <section className="flex flex-1 items-center justify-center px-5 py-12 sm:px-10">
        <div className="w-full max-w-sm">
          <div className="mb-8">
            <div className="mb-6 flex items-center gap-2.5 md:hidden">
              <span
                className={cn(
                  'inline-flex h-9 w-9 items-center justify-center rounded-xl text-white',
                  brand.panelClass,
                )}
              >
                <svg
                  viewBox="0 0 24 24"
                  className="h-4 w-4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                >
                  <path d="M4 7l8-4 8 4-8 4-8-4z" strokeLinejoin="round" />
                  <path d="M4 12l8 4 8-4M4 17l8 4 8-4" strokeLinejoin="round" />
                </svg>
              </span>
              <span className="font-display text-ink text-base font-extrabold">Exam Portal</span>
            </div>
            <p className="text-ink-subtle text-xs font-semibold tracking-wider uppercase">
              {brand.eyebrow}
            </p>
            <h1 className="text-ink mt-1 text-3xl font-extrabold tracking-tight">
              {brand.heading}
            </h1>
            <p className="text-ink-muted mt-2 text-sm">
              Sign in with the account your institution gave you.
            </p>
          </div>

          <form onSubmit={onSubmit} className="flex flex-col gap-4">
            {message ? <Alert tone="danger">{message}</Alert> : null}

            <IconInput
              label={brand.identifierLabel}
              icon={<User className="h-4 w-4" />}
              name="username"
              autoComplete="username"
              autoFocus
              required
              placeholder={brand.identifierPlaceholder}
              value={username}
              onChange={setUsername}
            />

            <IconInput
              label="Password"
              icon={<Lock className="h-4 w-4" />}
              name="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              required
              value={password}
              onChange={setPassword}
              trailing={
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="text-ink-subtle hover:text-ink p-1"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              }
            />

            <Button
              type="submit"
              size="lg"
              loading={login.isPending}
              className={cn('mt-2 w-full', brand.buttonClass)}
            >
              Sign in
              {login.isPending ? null : <ArrowRight className="h-4 w-4" aria-hidden="true" />}
            </Button>
          </form>

          <p className="text-ink-subtle mt-8 text-xs leading-relaxed">
            Forgotten your password? Contact your examinations office — passwords cannot be reset by
            email on this system.
          </p>
        </div>
      </section>
    </main>
  );
}

function IconInput({
  label,
  icon,
  value,
  onChange,
  trailing,
  ...rest
}: {
  label: string;
  icon: ReactNode;
  value: string;
  onChange: (v: string) => void;
  trailing?: ReactNode;
  name: string;
  type?: string;
  autoComplete?: string;
  autoFocus?: boolean;
  required?: boolean;
  placeholder?: string;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-ink text-sm font-medium">{label}</span>
      <span className="relative">
        <span className="text-ink-subtle pointer-events-none absolute top-1/2 left-3 -translate-y-1/2">
          {icon}
        </span>
        <input
          {...rest}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={cn(CONTROL, 'border-border h-11 pl-9', trailing ? 'pr-10' : undefined)}
        />
        {trailing ? (
          <span className="absolute top-1/2 right-2 -translate-y-1/2">{trailing}</span>
        ) : null}
      </span>
    </label>
  );
}
