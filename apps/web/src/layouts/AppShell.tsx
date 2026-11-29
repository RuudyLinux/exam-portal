import { useCallback, useState } from 'react';
import { Outlet } from 'react-router-dom';
import { Drawer } from '../components/ui';
import { useSession } from '../features/auth/useAuth';
import { cn } from '../lib/cn';
import { CommandPalette } from '../features/command/CommandPalette';
import { useCommandHotkey } from '../features/command/useCommandHotkey';
import { MobileTabBar } from './MobileTabBar';
import { filterNav, type NavGroup, type Portal } from './nav';
import { Brand, NavList, Sidebar } from './Sidebar';
import { TopBar } from './TopBar';

const COLLAPSE_KEY = 'exam-sidebar';

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === 'collapsed';
  } catch {
    return false;
  }
}

function writeCollapsed(collapsed: boolean) {
  try {
    localStorage.setItem(COLLAPSE_KEY, collapsed ? 'collapsed' : 'expanded');
  } catch {
    // Per-viewer convenience only.
  }
}

/**
 * Shared shell for the Admin, Staff and Student portals. Deliberately not
 * used by the exam runner, which has its own layout and visual language.
 */
export function AppShell({ portal, nav }: { portal: Portal; nav: NavGroup[] }) {
  const { user } = useSession();
  const groups = filterNav(nav, user);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [navOpen, setNavOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  useCommandHotkey(useCallback(() => setSearchOpen(true), []));

  const toggle = () => {
    setCollapsed((c) => {
      writeCollapsed(!c);
      return !c;
    });
  };

  const isStudent = portal === 'student';

  return (
    <div className="bg-surface-muted flex min-h-full">
      {isStudent ? (
        <aside className="border-border bg-surface sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r md:flex">
          <div className="flex h-16 items-center px-4">
            <Brand portal={portal} />
          </div>
          <div className="flex-1 overflow-y-auto px-3 pt-2 pb-4">
            <NavList groups={groups} />
          </div>
        </aside>
      ) : (
        <Sidebar portal={portal} groups={groups} collapsed={collapsed} onToggle={toggle} />
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          portal={portal}
          onOpenNav={() => setNavOpen(true)}
          onOpenSearch={() => setSearchOpen(true)}
        />
        <main className={cn('flex-1 overflow-x-hidden', isStudent && 'pb-20 md:pb-0')}>
          <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
            <Outlet />
          </div>
        </main>
      </div>

      {isStudent ? <MobileTabBar groups={groups} /> : null}

      <CommandPalette portal={portal} nav={nav} open={searchOpen} onOpenChange={setSearchOpen} />

      {isStudent ? null : (
        <Drawer
          open={navOpen}
          onOpenChange={setNavOpen}
          title="Navigation"
          side="left"
          widthClass="w-72 max-w-[85vw]"
        >
          <NavList groups={groups} label="Primary drawer" onNavigate={() => setNavOpen(false)} />
        </Drawer>
      )}
    </div>
  );
}
