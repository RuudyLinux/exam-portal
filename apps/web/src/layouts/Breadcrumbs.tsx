import { ChevronRight } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { CRUMB_LABELS, PORTAL_HOME, type Portal } from './nav';

export interface Crumb {
  label: string;
  to?: string;
}

/**
 * Derived from the URL alone, so every page gets breadcrumbs for free. A
 * segment with no label (an id) reads "Details"; pages that know a better
 * name (an exam's title) show it in their own header.
 */
export function useBreadcrumbs(portal: Portal): Crumb[] {
  const { pathname } = useLocation();
  const home = PORTAL_HOME[portal];
  const crumbs: Crumb[] = [{ label: portal === 'student' ? 'Home' : 'Dashboard', to: home }];

  const rest = pathname.slice(home.length).split('/').filter(Boolean);
  let acc = home;
  for (const seg of rest) {
    acc += `/${seg}`;
    crumbs.push({ label: CRUMB_LABELS[seg] ?? 'Details', to: acc });
  }
  // The current page is not a link.
  const last = crumbs[crumbs.length - 1]!;
  crumbs[crumbs.length - 1] = { label: last.label };
  return crumbs;
}

export function Breadcrumbs({ portal }: { portal: Portal }) {
  const crumbs = useBreadcrumbs(portal);
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="text-ink-muted flex min-w-0 items-center gap-1 text-sm">
        {crumbs.map((c, i) => (
          <li key={`${c.label}-${i}`} className="flex min-w-0 items-center gap-1">
            {i > 0 ? <ChevronRight className="text-ink-subtle h-3.5 w-3.5 shrink-0" /> : null}
            {c.to ? (
              <Link to={c.to} className="hover:text-ink truncate">
                {c.label}
              </Link>
            ) : (
              <span aria-current="page" className="text-ink truncate font-semibold">
                {c.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
