import { NavLink } from 'react-router-dom';
import { cn } from '../lib/cn';
import type { NavGroup } from './nav';

/** Student portal on phones: a bottom tab bar instead of a sidebar. */
export function MobileTabBar({ groups }: { groups: NavGroup[] }) {
  const items = groups.flatMap((g) => g.items);
  return (
    <nav
      aria-label="Primary mobile"
      className="border-border bg-surface/90 fixed inset-x-0 bottom-0 z-30 grid border-t pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden"
      style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
    >
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              cn(
                'flex flex-col items-center gap-1 py-2.5 text-[11px] font-semibold',
                isActive ? 'text-brand' : 'text-ink-subtle',
              )
            }
          >
            <Icon className="h-5 w-5" aria-hidden="true" />
            {item.label}
          </NavLink>
        );
      })}
    </nav>
  );
}
