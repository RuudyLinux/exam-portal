/**
 * Light / dark theme for the management shell and login portals.
 *
 * The exam runner never reads this: it pins `data-theme="light"` on its own
 * root, because a dark paper is harder to read on cheap lab panels.
 *
 * Storage can be missing or throw (private windows, blocked site data), so
 * every access is guarded and the app falls back to following the OS.
 */
export type ThemePref = 'light' | 'dark' | 'system';

const STORAGE_KEY = 'exam-theme';
const DARK_QUERY = '(prefers-color-scheme: dark)';

function isPref(value: unknown): value is ThemePref {
  return value === 'light' || value === 'dark' || value === 'system';
}

export function getThemePref(): ThemePref {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return isPref(stored) ? stored : 'system';
  } catch {
    return 'system';
  }
}

function systemIsDark(): boolean {
  try {
    return typeof window.matchMedia === 'function' && window.matchMedia(DARK_QUERY).matches;
  } catch {
    return false;
  }
}

export function applyTheme(pref: ThemePref): void {
  const resolved = pref === 'system' ? (systemIsDark() ? 'dark' : 'light') : pref;
  document.documentElement.dataset.theme = resolved;
}

export function setThemePref(pref: ThemePref): void {
  try {
    localStorage.setItem(STORAGE_KEY, pref);
  } catch {
    // Not persisted; still applied for this page view.
  }
  applyTheme(pref);
}

let subscribed = false;

export function initTheme(): void {
  applyTheme(getThemePref());
  if (subscribed || typeof window.matchMedia !== 'function') return;
  subscribed = true;
  try {
    window.matchMedia(DARK_QUERY).addEventListener('change', () => {
      if (getThemePref() === 'system') applyTheme('system');
    });
  } catch {
    // Older engines: theme still correct at load, just not live-updating.
  }
}
