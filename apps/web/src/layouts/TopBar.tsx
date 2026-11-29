import { Bell, Menu as MenuIcon, Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import { hasPermission, useSession } from '../features/auth/useAuth';
import { Breadcrumbs } from './Breadcrumbs';
import { PORTAL_HOME, type Portal } from './nav';
import { UserMenu } from './UserMenu';

export function TopBar({
  portal,
  onOpenNav,
  onOpenSearch,
}: {
  portal: Portal;
  onOpenNav: () => void;
  onOpenSearch: () => void;
}) {
  const { user } = useSession();
  const showBell = portal !== 'student' && hasPermission(user, 'security.view');

  return (
    <header className="border-border bg-surface/80 supports-[backdrop-filter]:bg-surface/70 sticky top-0 z-30 flex h-16 items-center gap-3 border-b px-4 backdrop-blur-md sm:px-6">
      <button
        type="button"
        onClick={onOpenNav}
        aria-label="Open navigation"
        className={
          portal === 'student'
            ? 'hidden'
            : 'text-ink-muted hover:bg-surface-sunken hover:text-ink rounded-control -ml-1 p-2 lg:hidden'
        }
      >
        <MenuIcon className="h-5 w-5" />
      </button>

      <div className="min-w-0 flex-1">
        <Breadcrumbs portal={portal} />
      </div>

      <button
        type="button"
        onClick={onOpenSearch}
        aria-label="Search"
        className="border-border bg-surface-muted text-ink-subtle hover:border-border-strong hover:text-ink-muted rounded-control hidden h-9 w-56 items-center gap-2 border px-3 text-sm transition-colors duration-150 md:flex"
      >
        <Search className="h-4 w-4" />
        <span className="flex-1 text-left">Search…</span>
        <kbd className="border-border bg-surface rounded border px-1.5 font-sans text-[10px] font-semibold">
          Ctrl K
        </kbd>
      </button>
      <button
        type="button"
        onClick={onOpenSearch}
        aria-label="Search"
        className="text-ink-muted hover:bg-surface-sunken rounded-control p-2 md:hidden"
      >
        <Search className="h-5 w-5" />
      </button>

      {showBell ? (
        <Link
          to={`${PORTAL_HOME[portal]}/security`}
          aria-label="Security events"
          className="text-ink-muted hover:bg-surface-sunken hover:text-ink rounded-control p-2"
        >
          <Bell className="h-5 w-5" />
        </Link>
      ) : null}

      <UserMenu />
    </header>
  );
}
