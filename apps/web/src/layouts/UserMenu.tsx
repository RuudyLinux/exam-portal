import { KeyRound, LogOut, Moon, Sun } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Menu } from '../components/ui';
import { portalLoginRoute } from '../features/auth/portals';
import { useLogout, useSession } from '../features/auth/useAuth';
import { setThemePref } from '../lib/theme';

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return (
    (parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '')
  ).toUpperCase();
}

function currentlyDark(): boolean {
  return document.documentElement.dataset.theme === 'dark';
}

export function UserMenu() {
  const { user } = useSession();
  const logout = useLogout();
  const navigate = useNavigate();
  const [dark, setDark] = useState(currentlyDark);

  if (!user) return null;

  const toggleTheme = () => {
    const next = currentlyDark() ? 'light' : 'dark';
    setThemePref(next);
    setDark(next === 'dark');
  };

  const signOut = () => {
    const role = user.role;
    logout.mutate(undefined, {
      // Back to the user's own portal — never another role's login page.
      onSettled: () => navigate(portalLoginRoute(role), { replace: true }),
    });
  };

  return (
    <Menu
      header={
        <div className="min-w-0">
          <p className="text-ink truncate text-sm font-semibold">{user.fullName}</p>
          <p className="text-ink-subtle truncate text-xs">{user.username}</p>
        </div>
      }
      trigger={
        <button
          type="button"
          aria-label="Account menu"
          className="bg-brand-gradient ring-surface flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ring-2 transition-transform duration-150 hover:scale-105"
        >
          {initials(user.fullName) || '?'}
        </button>
      }
      items={[
        {
          label: dark ? 'Light theme' : 'Dark theme',
          icon: dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />,
          onSelect: toggleTheme,
        },
        {
          label: 'Change password',
          icon: <KeyRound className="h-4 w-4" />,
          onSelect: () => navigate('/change-password'),
        },
        'separator',
        {
          label: 'Sign out',
          icon: <LogOut className="h-4 w-4" />,
          danger: true,
          disabled: logout.isPending,
          onSelect: signOut,
        },
      ]}
    />
  );
}
