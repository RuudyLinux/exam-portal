import { KeyRound, Mail, User } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button, Card, PageHeader } from '../../components/ui';
import { useSession } from '../auth/useAuth';

/** Read-only: details come from the institution and are changed by it. */
export function StudentProfilePage() {
  const { user } = useSession();
  if (!user) return null;
  const initials = user.fullName
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  return (
    <>
      <PageHeader title="Profile" description="Your account on this examination server." />
      <Card className="max-w-2xl overflow-hidden">
        <div className="bg-brand-gradient h-24" aria-hidden="true" />
        <div className="px-6 pb-6">
          <span className="bg-surface ring-surface text-brand -mt-10 inline-flex h-20 w-20 items-center justify-center rounded-2xl text-2xl font-extrabold shadow-lg ring-4">
            {initials}
          </span>
          <h2 className="text-ink mt-3 text-xl font-extrabold">{user.fullName}</h2>
          <dl className="mt-5 grid gap-4 sm:grid-cols-2">
            <div className="bg-surface-muted rounded-xl p-4">
              <dt className="text-ink-subtle flex items-center gap-1.5 text-xs font-semibold tracking-wide uppercase">
                <User className="h-3.5 w-3.5" /> Username
              </dt>
              <dd className="text-ink mt-1 font-mono text-sm">{user.username}</dd>
            </div>
            <div className="bg-surface-muted rounded-xl p-4">
              <dt className="text-ink-subtle flex items-center gap-1.5 text-xs font-semibold tracking-wide uppercase">
                <Mail className="h-3.5 w-3.5" /> Email
              </dt>
              <dd className="text-ink mt-1 text-sm">{user.email ?? 'Not on file'}</dd>
            </div>
          </dl>
          <p className="text-ink-subtle mt-5 text-sm">
            Something wrong here? Ask your examinations office to correct it.
          </p>
          <Link to="/change-password" className="mt-4 inline-block">
            <Button variant="secondary" icon={<KeyRound className="h-4 w-4" />}>
              Change password
            </Button>
          </Link>
        </div>
      </Card>
    </>
  );
}
