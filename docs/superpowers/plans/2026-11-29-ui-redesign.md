# UI Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the web app's plain UI with a new design system, app shell, exam hub and three separately branded login portals, without changing API behaviour or exam-runner logic.

**Architecture:** Foundation first (tokens, theme, primitives), then a new `AppShell` replacing `DashboardLayout`, then feature areas migrate one at a time onto the new primitives. Existing page logic is re-hosted, not rewritten. Every task ends with typecheck + tests green.

**Tech Stack:** React 18, Vite 6, Tailwind v4 (`@theme`), React Router 6, TanStack Query, Vitest + Testing Library, Playwright. New: Radix UI primitives, `lucide-react`, `cmdk`, `sonner`, `clsx`, `tailwind-merge`, `@fontsource-variable/inter`, `@fontsource/plus-jakarta-sans`.

**Spec:** `docs/superpowers/specs/2026-11-29-ui-redesign-design.md`

All paths below are relative to `apps/web/` unless they start with `docs/` or `packages/`.

Commands used throughout (run from repo root):

- Typecheck: `pnpm --filter @exam/web typecheck` → exits 0
- Unit tests: `pnpm --filter @exam/web test` → all pass
- Single file: `pnpm --filter @exam/web exec vitest run <path>`
- Build: `pnpm --filter @exam/web build` → exits 0

## Global Constraints

- No API, database or `packages/shared` changes.
- Do not modify exam-runner logic files: `src/features/exam-runner/{clock,queue,sync,signals,responses,push,useRunner}.ts`.
- `--color-palette-*` token values stay byte-identical: `not-visited #cfd4db`, `not-answered #c0392b`, `answered #1e8449`, `marked #6c3fb5`, `answered-marked #6c3fb5`.
- `.exam-surface` keeps `animation: none !important; transition: none !important`. Runner is light-only.
- Fonts and icons bundled; no runtime request to any external host (no Google Fonts CDN).
- Brand: indigo `#4f46e5` → violet `#7c3aed` gradient. Headings Plus Jakarta Sans 700/800; body Inter; numbers `tabular-nums`.
- Card radius 14px; dashboard transitions 150–200ms; honour `prefers-reduced-motion`.
- Login pages: no role tabs, no switcher, no link or text naming another portal. Same for 404 and change-password pages.
- Sign-out lands on the signed-out user's own portal: `ADMIN → /admin/login`, `STAFF → /staff/login`, `STUDENT → /student/login`.
- Dark mode: all dashboards (admin, staff, student) and login pages; never the runner. Storage key `exam-theme`, values `light | dark | system`, every access wrapped in try/catch.
- Hub tab visibility mirrors today's rules exactly (Task 9 table). No editability change.
- Tests may be updated for new markup/labels; never deleted to pass.
- Leave unrelated uncommitted files alone (`apps/api/package.json`, `start.bat`, `stop.bat`). Never `git add -A`.

## Review Focus

1. Session expires while a staff member is on `/staff/...` → they land on `/staff/login`, never `/student/login`. (Task 4 test.)
2. `localStorage` throws (private window, blocked storage) → app renders in system theme, no crash. (Task 1 test.)
3. URL with unknown or not-permitted hub tab (`/admin/exams/5/foo`, or `settings` on a LIVE exam) → redirects to that exam's `overview`. (Task 9 test.)
4. User whose permissions hide every item in a nav group → the group heading is not rendered (no empty "Live" header). (Task 3 test.)
5. Phone width 375px with a wide data table → table scrolls inside its own container; page body never scrolls horizontally. (Task 2 DataTable test asserts wrapper has `overflow-x-auto`; Task 14 manual check.)

---

### Task 1: Tokens, fonts, theme plumbing

**Files:**

- Modify: `package.json` (add deps)
- Modify: `src/styles/index.css`
- Modify: `src/main.tsx` (import fonts, call `initTheme()`)
- Create: `src/lib/theme.ts`, `src/lib/cn.ts`
- Test: `src/lib/theme.test.ts`

**Interfaces:**

- Produces:
  - `type ThemePref = 'light' | 'dark' | 'system'`
  - `getThemePref(): ThemePref` (returns `'system'` if storage missing/throws/invalid)
  - `setThemePref(pref: ThemePref): void` (persists, then applies)
  - `applyTheme(pref: ThemePref): void` (sets `document.documentElement.dataset.theme` to resolved `'light' | 'dark'`)
  - `initTheme(): void` (apply stored pref; subscribe to `prefers-color-scheme` changes while pref is `system`)
  - `cn(...inputs: ClassValue[]): string` (clsx + tailwind-merge)
  - CSS tokens (Tailwind classes): `bg-surface`, `bg-surface-muted`, `bg-surface-sunken`, `border-border`, `border-border-strong`, `text-ink`, `text-ink-muted`, `text-ink-subtle`, `bg-brand`, `bg-brand-hover`, `bg-brand-subtle`, `text-brand`, `brand-2` (violet `#7c3aed`), status `success|warning|danger|info` + `-subtle`, `font-display`, `rounded-card` (14px), `rounded-control` (8px), `shadow-card`. Utility classes `.bg-brand-gradient`, `.text-brand-gradient`, `.live-dot` (pulsing 8px green dot).

- [ ] **Step 1: Install deps**

Run (repo root): `pnpm --filter @exam/web add @radix-ui/react-dialog @radix-ui/react-dropdown-menu @radix-ui/react-tabs @radix-ui/react-tooltip lucide-react cmdk sonner clsx tailwind-merge @fontsource-variable/inter @fontsource/plus-jakarta-sans`
Expected: installs; `package.json` lists exact resolved versions.

- [ ] **Step 2: Write failing tests** `src/lib/theme.test.ts`

```ts
it('defaults to system when nothing stored', () => {
  localStorage.clear();
  expect(getThemePref()).toBe('system');
});
it('persists and applies dark', () => {
  setThemePref('dark');
  expect(localStorage.getItem('exam-theme')).toBe('dark');
  expect(document.documentElement.dataset.theme).toBe('dark');
});
it('ignores invalid stored value', () => {
  localStorage.setItem('exam-theme', 'purple');
  expect(getThemePref()).toBe('system');
});
it('survives storage that throws', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  expect(getThemePref()).toBe('system');
  expect(() => setThemePref('dark')).not.toThrow();
  expect(document.documentElement.dataset.theme).toBe('dark');
});
it('system resolves via matchMedia', () => {
  mockMatchMedia(true);
  applyTheme('system');
  expect(document.documentElement.dataset.theme).toBe('dark');
});
```

(`mockMatchMedia(dark: boolean)` is a local helper stubbing `window.matchMedia`.)

- [ ] **Step 3: Run, expect FAIL** — `pnpm --filter @exam/web exec vitest run src/lib/theme.test.ts` → module not found.

- [ ] **Step 4: Implement `theme.ts`, `cn.ts`**

- [ ] **Step 5: Rewrite tokens in `src/styles/index.css`**

Keep the `@theme` block structure and the whole "Exam runner" section unchanged in values. Light values: surface `#ffffff`, surface-muted `#f8fafc`, surface-sunken `#f1f5f9`, border `#e2e8f0`, border-strong `#cbd5e1`, ink `#0f172a`, ink-muted `#475569`, ink-subtle `#94a3b8`, brand `#4f46e5`, brand-hover `#4338ca`, brand-subtle `#eef2ff`, brand-2 `#7c3aed`. Add `--font-display: 'Plus Jakarta Sans', var(--font-sans)`; `--font-sans` starts with `'Inter Variable'`. Dark overrides under `:root[data-theme='dark']`: surface `#0f172a`, surface-muted `#020617`, surface-sunken `#1e293b`, border `#1e293b`, border-strong `#334155`, ink `#f1f5f9`, ink-muted `#cbd5e1`, ink-subtle `#64748b`, brand-subtle `#1e1b4b`; status `-subtle` colours darkened to ~15% alpha of their base. `.exam-surface` re-declares the light surface/ink values so the runner never inherits dark. Add `.live-dot` keyframe pulse (disabled by the existing reduced-motion rule and `.exam-surface` rule).

- [ ] **Step 6: Import fonts and init theme in `main.tsx`**: `import '@fontsource-variable/inter'; import '@fontsource/plus-jakarta-sans/700.css'; import '@fontsource/plus-jakarta-sans/800.css';` then `initTheme()` before render.

- [ ] **Step 7: Verify** — theme tests PASS; full `test`, `typecheck`, `build` pass. `grep -r "fonts.googleapis" dist` → no match.

- [ ] **Step 8: Commit** — `git add apps/web/package.json pnpm-lock.yaml apps/web/src/styles/index.css apps/web/src/main.tsx apps/web/src/lib/theme.ts apps/web/src/lib/cn.ts apps/web/src/lib/theme.test.ts` → `feat(web): design tokens, bundled fonts, theme plumbing`

---

### Task 2: UI primitives

**Files:**

- Modify: `src/components/ui/Button.tsx`, `src/components/ui/Field.tsx`, `src/components/ui/index.tsx`
- Create: `src/components/ui/{Dialog,Drawer,Tabs,Menu,Tooltip,Toast,DataTable,Pagination,Skeleton,StatusPill,Sparkline,EmptyState}.tsx`
- Test: `src/components/ui/ui.test.tsx`

**Interfaces:**

- Consumes: `cn` (Task 1).
- Produces (all exported from `components/ui/index.tsx`; existing exports `Card, CardHeader, StatCard, Badge, Alert, EmptyState, PageHeader, Table, Th, Td, Button, TextField, SelectField` keep their names and props so untouched pages compile):
  - `Button` adds `variant: 'gradient'` and `icon?: ReactNode`, `iconOnly?: boolean` (requires `aria-label`).
  - `TextareaField`, `CheckboxField`, `Switch({ checked, onCheckedChange, label })`.
  - `Dialog({ open, onOpenChange, title, description?, children, footer?, size?: 'sm'|'md'|'lg'|'xl' })`
  - `Drawer({ open, onOpenChange, title, side?: 'right'|'left', children, footer? })`
  - `Tabs({ value, onValueChange, items: { value: string; label: string; icon?: ReactNode; badge?: ReactNode }[], children })`, `TabPanel({ value, children })`
  - `Menu({ trigger, items: ({ label; icon?; onSelect; danger? } | 'separator')[] })`
  - `Tooltip({ content, children })`
  - `Toaster` (mount once) and `toast` re-exported from `sonner`.
  - `DataTable<T>({ columns: { key: string; header: string; cell: (row: T) => ReactNode; sortable?: boolean; className?: string }[]; rows: T[] | undefined; loading?: boolean; error?: string | null; empty?: { title: string; hint?: string; icon?: ReactNode }; search?: { value: string; onChange: (v: string) => void; placeholder?: string }; toolbar?: ReactNode; sort?: { key: string; dir: 'asc'|'desc' }; onSortChange?: (s) => void; pagination?: { page: number; limit: number; total: number; onPageChange: (p: number) => void }; rowKey: (row: T) => string; onRowClick?: (row: T) => void })`
  - `StatusPill({ status: 'DRAFT'|'PUBLISHED'|'LIVE'|'CLOSED'|'CANCELLED' })` — LIVE renders `.live-dot`.
  - `Sparkline({ values: number[]; className? })` — inline SVG polyline, renders nothing for `< 2` values.
  - `StatCard` adds optional `trend?: number[]` (renders Sparkline) and `icon?: ReactNode`.
  - `EmptyState` adds optional `icon?: ReactNode` and `action?: ReactNode`.
  - `PageHeader` adds optional `eyebrow?: ReactNode`.

- [ ] **Step 1: Write failing tests** `ui.test.tsx`

```tsx
it('Dialog renders title and closes on Escape', async () => { /* open → getByRole('dialog', {name: 'Edit'}) → Esc → onOpenChange(false) */ });
it('Tabs switch panel by click', ...);   // getByRole('tab', {name:'Two'}) click → onValueChange('two')
it('DataTable shows loading skeleton, empty state, rows', ...); // loading → getByTestId('table-skeleton'); [] → getByText(empty.title); rows → getAllByRole('row').length === rows+1
it('DataTable wrapper scrolls horizontally', ...); // container.querySelector('[data-table-scroll]') has class 'overflow-x-auto'
it('DataTable pagination calls onPageChange', ...); // total 45, limit 20, click 'Next page' → onPageChange(2); 'Page 1 of 3' visible
it('StatusPill LIVE has live dot and text', ...); // getByText('Live'); container.querySelector('.live-dot')
it('Sparkline renders nothing for one value', ...);
it('iconOnly Button exposes aria-label', ...);
```

- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement primitives.** Dialog/Drawer/Tabs/Menu/Tooltip wrap Radix; Drawer = Radix Dialog positioned to a side. Tabs is controlled (URL sync is the caller's job). Styling uses tokens only, so dark mode works automatically.
- [ ] **Step 4: Verify** — `ui.test.tsx` PASS; full suite, typecheck PASS.
- [ ] **Step 5: Commit** — `feat(web): UI primitive library on Radix`

---

### Task 3: App shell (sidebar, top bar, user menu, mobile)

**Files:**

- Create: `src/layouts/nav.ts`, `src/layouts/AppShell.tsx`, `src/layouts/Sidebar.tsx`, `src/layouts/TopBar.tsx`, `src/layouts/Breadcrumbs.tsx`, `src/layouts/UserMenu.tsx`, `src/layouts/MobileTabBar.tsx`
- Delete: `src/layouts/DashboardLayout.tsx` (after router switched)
- Modify: `src/router.tsx` (use `AppShell`), `src/main.tsx` (mount `<Toaster />`)
- Test: `src/layouts/shell.test.tsx`

**Interfaces:**

- Consumes: primitives (Task 2), `setThemePref/getThemePref` (Task 1), `hasPermission, useSession, useLogout` from `features/auth/useAuth`, `portalLoginRoute` (Task 4 — until then, inline `'/'`; Task 4 replaces it).
- Produces:
  - `interface NavItem { to: string; label: string; icon: LucideIcon; permission?: string; end?: boolean; badge?: 'liveCount' }`
  - `interface NavGroup { label: string; items: NavItem[] }`
  - `ADMIN_NAV: NavGroup[]`, `STAFF_NAV: NavGroup[]`, `STUDENT_NAV: NavGroup[]` — groups/items exactly per spec §7.2–7.4 (Student: Home `/student`, Exams `/student/exams`, Results `/student/results`, Profile `/student/profile`; single unlabeled group).
  - `filterNav(groups: NavGroup[], user: AuthenticatedUser | null): NavGroup[]` — drops unpermitted items and empty groups.
  - `AppShell({ portal: 'admin'|'staff'|'student'; nav: NavGroup[] })` renders `<Outlet/>`.
  - `useBreadcrumbs(): { label: string; to?: string }[]` — from a static `CRUMB_LABELS: Record<string,string>` keyed by path segment (`students → 'Students'`, `exams → 'Examinations'`, …); ids render via `useMatches()` `handle.crumb` when a route provides it, otherwise "Details".
  - Live badge: `useLiveExamCount(): number` using the same query `MonitoringPage` uses, filtered to `status === 'LIVE'`, `staleTime 30s`; only queried if user has `exam.monitor`.

- [ ] **Step 1: Failing tests** `shell.test.tsx`

```tsx
it('filterNav drops items without permission and empty groups', () => {
  const groups = filterNav(ADMIN_NAV, userWith(['student.view']));
  expect(groups.map(g => g.label)).toEqual(['Overview', 'People']);
  expect(groups[1].items.map(i => i.label)).toEqual(['Students']);
});
it('sidebar renders group headings and active link', ...); // at /admin/students: getByRole('link',{name:/Students/}) has aria-current="page"
it('user menu offers theme, change password, sign out', ...); // open menu → getByRole('menuitem',{name:'Sign out'})
it('mobile: menu button opens nav drawer', ...); // getByRole('button',{name:'Open navigation'}) → dialog with links
it('student shell shows bottom tab bar', ...); // portal="student" → getByRole('navigation',{name:'Primary mobile'})
it('breadcrumbs show section label', ...); // /admin/questions → 'Question Bank'
```

- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Sidebar: `w-64` on `lg+`, collapsible to `w-[72px]` icon rail (state in `localStorage` key `exam-sidebar`, try/catch); below `lg` hidden, opened via `Drawer`. TopBar: sticky, `bg-surface/80 backdrop-blur`, breadcrumbs left, search trigger button ("Search… Ctrl K", wired in Task 13), bell (admin/staff with `security.view`, links to security page), `UserMenu` (avatar initials on gradient). Student portal: TopBar without bell; `MobileTabBar` below `md`.
- [ ] **Step 4: Switch `router.tsx`** to `<AppShell portal="admin" nav={ADMIN_NAV} />` etc.; delete `DashboardLayout.tsx`; fix imports (`grep -r DashboardLayout src` → none).
- [ ] **Step 5: Verify** — shell tests PASS; full suite, typecheck, build PASS.
- [ ] **Step 6: Commit** — `feat(web): new app shell with grouped nav, top bar, mobile drawer`

---

### Task 4: Separate login portals + redirect fixes

**Files:**

- Create: `src/features/auth/portals.ts`, `src/features/auth/PortalLogin.tsx`, `src/features/auth/StudentLoginPage.tsx`, `src/features/auth/StaffLoginPage.tsx`, `src/features/auth/AdminLoginPage.tsx`
- Delete: `src/features/auth/LoginPage.tsx`
- Modify: `src/router.tsx` (lazy login routes), `src/components/RequireAuth.tsx` (use `portalLoginRoute`), `src/layouts/UserMenu.tsx` (sign-out target), `src/features/auth/ChangePasswordPage.tsx`, `src/components/PlaceholderPage.tsx` (404 copy)
- Test: `src/features/auth/portals.test.tsx`; update `src/components/RequireAuth.test.tsx` if imports move

**Interfaces:**

- Consumes: `useLogin(role)`, `useSession`, `ROLE_HOME_ROUTE` (unchanged), primitives.
- Produces:
  - `portalLoginRoute(role: UserRole): '/admin/login' | '/staff/login' | '/student/login'`
  - `PortalLogin({ role: UserRole; brand: PortalBrand })` where `interface PortalBrand { title: string; heading: string; tagline?: string; identifierLabel: string; panelClass: string; docTitle: string }`
  - `PortalLogin` sets `document.title = brand.docTitle` and swaps the favicon `<link rel="icon">` to `brand.favicon` (inline SVG data URI of the logo mark tinted with the portal colour: student `#6366f1`, staff `#0d9488`, admin `#334155`); add `favicon: string` to `PortalBrand`.
  - Each `*LoginPage.tsx` has a **default export** (for `React.lazy`) that renders `PortalLogin` with its own brand constant defined in that file only. `portals.ts` contains only `portalLoginRoute` — no brand table — so no portal's copy is imported by another.

Brand values:

- Student: heading "Welcome back", tagline "Fair exams. Calm students. Clear results.", panel indigo/violet/sky mesh gradient on `#1e1b4b`, docTitle "Student Sign In · Exam Portal".
- Staff: heading "Staff portal", tagline "Build papers, run exams, review results.", panel teal `#0d9488` / blue `#2563eb` mesh on `#042f2e`, docTitle "Staff Sign In · Exam Portal".
- Admin: heading "Administration", no tagline, panel solid `#0f172a` with subtle grid, docTitle "Administrator Sign In · Exam Portal".
- `identifierLabel`: before coding, check what the student/staff import stores as `username` (`StudentImportDialog.tsx`, API `apps/api` student import). Use "Enrollment number" for students and "Staff username" for staff if that matches; otherwise "Username". Admin: "Username".
- Footer copy (all three, unchanged meaning): "Forgotten your password? Contact your examination administrator — passwords cannot be reset by email on this system."

- [ ] **Step 1: Failing tests** `portals.test.tsx`

```tsx
const OTHER = { STUDENT: [/staff/i, /admin/i], STAFF: [/student/i, /admin/i], ADMIN: [/student/i, /staff/i] };
it.each(['STUDENT','STAFF','ADMIN'])('%s login mentions no other portal', async (role) => {
  const { container } = renderLogin(role);
  for (const re of OTHER[role]) expect(container.textContent).not.toMatch(re);
  for (const a of container.querySelectorAll('a')) expect(a.getAttribute('href')).not.toMatch(/\/(admin|staff|student)\/login/);
  expect(screen.queryByRole('tab')).toBeNull();
});
it('sets document title per portal', ...);  // ADMIN → 'Administrator Sign In · Exam Portal'
it.each([['ADMIN','/admin/login'],['STAFF','/staff/login'],['STUDENT','/student/login']])(
  'sign-out as %s lands on %s', async (role, path) => { /* render shell at portal home, click Sign out, expect location path */ });
it('expired session on staff route redirects to /staff/login', ...); // useSession → user null at /staff/exams → location '/staff/login'
it('404 page names no portal', ...);
it('change-password page links to no login portal', ...);
```

Note: the "mentions no other portal" regex for STAFF must exclude the word "student" from staff copy — the staff tagline above avoids it deliberately; keep it that way.

- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** `PortalLogin` (two-panel: brand panel hidden below `md`, form card right; dark-mode aware), the three pages, `portalLoginRoute`. Router: `const StudentLoginPage = lazy(() => import('./features/auth/StudentLoginPage'))` ×3, wrapped in `Suspense` with a neutral spinner (no portal text). `RequireAuth` imports `portalLoginRoute` instead of its local `LOGIN_ROUTE`. `UserMenu` sign-out: capture `user.role` before mutate, then `navigate(portalLoginRoute(role), { replace: true })`. Remove any portal links from ChangePasswordPage/404.
- [ ] **Step 4: Verify** — portals tests, RequireAuth tests PASS; full suite, typecheck, build. In `dist/assets`, confirm three separate login chunks exist (`ls dist/assets | grep -i login` → 3 files).
- [ ] **Step 5: Commit** — `feat(web): three separately branded login portals; sign-out returns to own portal`

---

### Task 5: Dashboards

**Files:**

- Modify: `src/features/admin/dashboard/AdminDashboard.tsx`, `src/features/staff/StaffDashboard.tsx`, `src/features/student/StudentDashboard.tsx`, `src/features/analytics/OverviewPanel.tsx`, `src/features/analytics/charts.tsx` (restyle only)
- Create: `src/features/dashboard/LiveExamStrip.tsx`, `src/features/dashboard/NeedsAttention.tsx`, `src/features/student/NextExamHero.tsx`, `src/lib/countdown.ts`
- Test: `src/features/dashboard/dashboard.test.tsx`, `src/lib/countdown.test.ts`

**Interfaces:**

- Consumes: existing endpoints only (`exams`, `monitoring`, `analytics.overview`, `students`, `staff`, `academics`, `studentExams`, `results`), primitives.
- Produces:
  - `formatCountdown(msRemaining: number): string` → `'HH:MM:SS'`, clamps negatives to `'00:00:00'`, hours may exceed 24 (`'49:00:00'`).
  - `LiveExamStrip({ base: '/admin' | '/staff' })` — one card per LIVE exam: live dot, name, class, started/total, time left, flag count if the monitoring list provides it; links to `${base}/exams/:id/monitor`. Renders nothing if none live.
  - `NeedsAttention({ base })` — items derived only from data already fetched: DRAFT exams whose `windowStart` is within 48h; CLOSED exams with results not released (only if the exam list exposes that field — otherwise omit); open security events count (if user has `security.view`). Empty → "All clear" empty state.
  - `NextExamHero({ exam })` — gradient card: name, duration, question count, countdown to `windowStart` (or "Open now"), action button linking to `/student/exams/:id`.

- [ ] **Step 1: Failing tests**

```ts
expect(formatCountdown(3_723_000)).toBe('01:02:03');
expect(formatCountdown(-5)).toBe('00:00:00');
expect(formatCountdown(49 * 3_600_000)).toBe('49:00:00');
```

```tsx
it('LiveExamStrip lists only LIVE exams with link to monitor tab', ...); // href '/admin/exams/7/monitor'
it('LiveExamStrip renders nothing when none live', ...);
it('NeedsAttention shows draft starting within 48h', ...);
it('NeedsAttention empty shows All clear', ...);
it('Student dashboard hero shows nearest upcoming exam and countdown', ...);
it('Student dashboard with no exams shows empty state', ...);
```

- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** per spec §7.6. Admin: greeting (display font, time-of-day), LiveExamStrip, NeedsAttention, StatCards (icons; `trend` only where `analytics.overview` returns a series), OverviewPanel restyled. Staff: same scoped by what their endpoints already return. Student: greeting with gradient text, NextExamHero, stat cards (average from results list), recent results list, empty states. Countdown ticks via `setInterval(1000)` cleared on unmount.
- [ ] **Step 4: Verify** — new tests + existing `analytics-ui.test.tsx` PASS (update selectors only if labels changed); typecheck.
- [ ] **Step 5: Commit** — `feat(web): status-first dashboards for admin, staff, student`

---

### Task 6: People — Students, Staff, Classes & Subjects

**Files:**

- Modify: `src/features/admin/students/StudentsPage.tsx`, `StudentImportDialog.tsx`, `src/features/admin/staff/StaffPage.tsx`, `StaffPermissionsDialog.tsx`, `src/features/admin/academics/AcademicsPage.tsx`
- Test: `src/features/admin/people.test.tsx`

**Interfaces:** Consumes `DataTable`, `Dialog`, `Drawer`, `Menu`, `toast`, `Tabs`. Produces nothing new.

- [ ] **Step 1: Failing tests** — `StudentsPage`: search input debounced (300ms) updates the list query `search` param; pagination "Next page" requests `page: 2`; import button opens `getByRole('dialog', { name: /import students/i })`. `StaffPermissionsDialog` opens as a `dialog` role with the staff member's name in its title. `AcademicsPage` uses tabs `Classes` / `Subjects` (`getByRole('tab', { name: 'Subjects' })`).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement**: tables → `DataTable` with server pagination using the existing `page/limit` params; row actions → `Menu`; existing dialogs re-hosted in `Dialog` (form logic unchanged); success → `toast.success(...)`. Academics split into Classes/Subjects tabs (`?tab=` search param).
- [ ] **Step 4: Verify** — tests PASS; full suite, typecheck.
- [ ] **Step 5: Commit** — `feat(web): people pages on DataTable and dialogs`

---

### Task 7: Question Bank

**Files:**

- Modify: `src/features/questions/QuestionBankPage.tsx`, `QuestionEditorDialog.tsx`, `QuestionImportDialog.tsx`
- Test: update `src/features/questions/QuestionEditorDialog.test.tsx`; add cases to `src/features/questions/questions.test.tsx`

**Interfaces:** Consumes `DataTable`, `Dialog` (`size="xl"` for the editor), `Drawer`, `StatusPill`-style badges, `toast`.

- [ ] **Step 1: Failing tests** — filters (subject, difficulty, status) render in the DataTable toolbar and change the query; clicking a row opens a preview `Drawer` (`getByRole('dialog', { name: <question title/excerpt> })`) rendering via `RichText`; editor opens as `dialog` named "New question" / "Edit question". Existing `QuestionEditorDialog.test.tsx` assertions keep passing (adjust only container queries).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Editor logic untouched; only the frame (Dialog) and field components change.
- [ ] **Step 4: Verify** — tests PASS; typecheck.
- [ ] **Step 5: Commit** — `feat(web): question bank redesign`

---

### Task 8: Examinations list + create flow

**Files:**

- Modify: `src/features/exams/ExamsPage.tsx`, `src/features/exams/ExamEditorPage.tsx`
- Test: `src/features/exams/exams-list.test.tsx`

**Interfaces:**

- Consumes: `DataTable`, `StatusPill`, `Tabs`.
- Produces: `ExamEditorPage({ examId }: { examId?: string })` — when `examId` prop is given it is used; otherwise falls back to `useParams().id` (so `/exams/new` still works). On successful create, navigate to `${base}/exams/${id}/overview`; on save of an existing exam, navigate to `${base}/exams/${id}/overview`.

- [ ] **Step 1: Failing tests** — ExamsPage: status filter tabs `All / Draft / Published / Live / Closed / Cancelled` filter rows; LIVE row shows live dot; row links to `/admin/exams/:id` (hub). Editor: rendering with `examId="9"` prop loads exam 9; after create mock resolves `{ id: '12' }`, location becomes `/admin/exams/12/overview`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** `/exams/new`: editor sections laid out as a stepped form (Basics → Schedule → Marking → Paper) with a sticky step rail on `lg+`; one submit as today (no extra API calls). Non-DRAFT guard at `ExamEditorPage.tsx:118` stays.
- [ ] **Step 4: Verify** — tests + `BlueprintBuilder.test.tsx` PASS; typecheck.
- [ ] **Step 5: Commit** — `feat(web): exams list and stepped create flow`

---

### Task 9: Exam hub

**Files:**

- Create: `src/features/exams/hub/hubTabs.ts`, `src/features/exams/hub/ExamHubPage.tsx`, `src/features/exams/hub/ExamHubHeader.tsx`, `src/features/exams/hub/OverviewTab.tsx`, `src/features/exams/hub/QuestionsTab.tsx`, `src/features/exams/hub/HubRedirect.tsx`
- Modify: `src/features/exams/ExamDetailPage.tsx` (split: header actions → `ExamHubHeader`; Summary + AssignmentCard + Preview/Cancel dialogs → `OverviewTab`; blueprint card + `RecheckButton` → `QuestionsTab`; then delete `ExamDetailPage.tsx` and export moved pieces from their new files), `src/features/monitoring/ExamMonitorPage.tsx`, `src/features/results/ExamResultsPage.tsx`, `src/features/analytics/ExamAnalyticsPage.tsx` (each accepts `{ examId?: string }` prop, falling back to `useParams().examId`; remove their own back-links/page headers when rendered inside the hub via `embedded?: boolean` prop), `src/router.tsx`
- Test: `src/features/exams/hub/hub.test.tsx`

**Interfaces:**

- Consumes: `ExamEditorPage({ examId })` (Task 8), `SebPanel({ examId, requireSeb })` (unchanged), `Tabs`, `StatusPill`, exam detail query used by today's `ExamDetailPage`.
- Produces:
  - `type HubTab = 'overview' | 'questions' | 'settings' | 'seb' | 'monitor' | 'results' | 'analytics'`
  - `visibleHubTabs(exam: { status: ExamStatus }, can: (perm: string) => boolean): HubTab[]` — pure; table below.
  - `HubRedirect({ tab }: { tab: HubTab })` — reads `examId` param, `<Navigate to={`../../exams/${examId}/${tab}`} replace />` resolved relative to the portal base.
  - Routes (admin and staff trees): `exams/:id` → redirect to `exams/:id/overview`; `exams/:id/:tab` → `ExamHubPage`; `exams/:id/edit` → `HubRedirect tab="settings"` (needs param `id`, handle both param names); `monitoring/:examId` → monitor; `results/:examId` → results; `results/:examId/analytics` → analytics.

Tab visibility (mirrors today's `ExamDetailPage`, `MonitoringPage`, `ResultsPage`):

| Tab       | Shown when                                                                    |
| --------- | ----------------------------------------------------------------------------- |
| overview  | always                                                                        |
| questions | always (read-only blueprint; Recheck button when status ∈ {DRAFT, PUBLISHED}) |
| settings  | status = DRAFT and `can('exam.edit')`                                         |
| seb       | status ∈ {DRAFT, PUBLISHED} and `can('exam.seb_config')`                      |
| monitor   | status ∈ {PUBLISHED, LIVE} and `can('exam.monitor')`                          |
| results   | status ∉ {DRAFT, CANCELLED} and `can('result.view')`                          |
| analytics | status ∉ {DRAFT, CANCELLED} and `can('result.view')`                          |

Header actions keep today's exact conditions: Edit (→ settings tab) when DRAFT && `exam.edit`; Preview paper always; Publish when DRAFT && `exam.publish`; Cancel when status ∈ {DRAFT, PUBLISHED} && role ADMIN; Delete when DRAFT && role ADMIN. Add "Open monitor" (→ monitor tab) when that tab is visible and status = LIVE.

- [ ] **Step 1: Failing tests** `hub.test.tsx`

```ts
const all = () => true;
expect(visibleHubTabs({ status: 'DRAFT' }, all)).toEqual([
  'overview',
  'questions',
  'settings',
  'seb',
]);
expect(visibleHubTabs({ status: 'PUBLISHED' }, all)).toEqual([
  'overview',
  'questions',
  'seb',
  'monitor',
  'results',
  'analytics',
]);
expect(visibleHubTabs({ status: 'LIVE' }, all)).toEqual([
  'overview',
  'questions',
  'monitor',
  'results',
  'analytics',
]);
expect(visibleHubTabs({ status: 'CLOSED' }, all)).toEqual([
  'overview',
  'questions',
  'results',
  'analytics',
]);
expect(visibleHubTabs({ status: 'CANCELLED' }, all)).toEqual(['overview', 'questions']);
expect(visibleHubTabs({ status: 'LIVE' }, (p) => p !== 'exam.monitor')).not.toContain('monitor');
```

```tsx
it('unknown tab redirects to overview', ...);           // /admin/exams/5/foo → /admin/exams/5/overview
it('not-permitted tab redirects to overview', ...);     // LIVE exam at /admin/exams/5/settings → overview
it('old monitor URL redirects to hub', ...);            // /admin/monitoring/5 → /admin/exams/5/monitor
it('old results + analytics URLs redirect', ...);       // /staff/results/5 → /staff/exams/5/results ; /staff/results/5/analytics → /staff/exams/5/analytics
it('old edit URL redirects to settings', ...);          // /admin/exams/5/edit → /admin/exams/5/settings
it('clicking a tab updates the URL', ...);
it('header shows Publish only for DRAFT with exam.publish', ...);
```

- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement `hubTabs.ts`**, run its tests → PASS.
- [ ] **Step 4: Implement hub page, header, tabs, redirects, router.** Overview tab: lifecycle timeline (Draft → Published → Live → Closed; Cancelled shown as terminal red state), key counts from the exam detail payload (`_count.eligibleStudents`, etc.), the existing Summary and AssignmentCard. "Recent activity" omitted unless an existing endpoint already returns it (spec §9). Existing tests in `monitoring-ui.test.tsx` and `results-ui.test.tsx` must still pass — they render the pages standalone, so the `examId` param fallback must keep working.
- [ ] **Step 5: Verify** — hub tests, monitoring/results/analytics UI tests PASS; full suite, typecheck, build.
- [ ] **Step 6: Commit** — `feat(web): exam hub with tabbed views and legacy URL redirects`

---

### Task 10: Monitoring list, Security Events, System

**Files:**

- Modify: `src/features/monitoring/MonitoringPage.tsx`, `SessionDrawer.tsx`, `SecurityEventsPage.tsx`, `ExamMonitorPage.tsx` (visual only), `src/features/admin/system/SystemPage.tsx`
- Test: update `monitoring-ui.test.tsx`, `system-ui.test.tsx`

**Interfaces:** Consumes `DataTable`, `Drawer`, `StatusPill`, `Tabs`, `toast`.

- [ ] **Step 1: Failing tests** — MonitoringPage rows link to `${base}/exams/:id/monitor`; `SessionDrawer` renders inside `Drawer` (`getByRole('dialog')`) with the student's name in its title; SecurityEventsPage uses DataTable with severity filter; SystemPage sections become tabs (one tab per existing section, labels = existing section headings).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Monitor roster: denser cards/table with live dot, per-row state colours from status tokens; no change to `monitorFeed.ts` / `useMonitorFeed.ts`.
- [ ] **Step 4: Verify** — tests PASS; typecheck.
- [ ] **Step 5: Commit** — `feat(web): monitoring, security events and system pages redesign`

---

### Task 11: Results & Analytics (staff/admin) and student area

**Files:**

- Modify: `src/features/results/ResultsPage.tsx`, `ReviewList.tsx`, `SessionResultDialog.tsx`, `src/features/analytics/ExportMenu.tsx`, `src/features/student/{StudentExamsPage,ExamInstructionsPage,SubmissionPage,StudentResultsPages,StudentProgressPages}.tsx`, `src/router.tsx`, `src/components/PlaceholderPage.tsx` (Profile placeholder restyle)
- Test: update `results-ui.test.tsx`; add `src/features/student/student-ui.test.tsx`

**Interfaces:**

- Consumes: primitives, `formatCountdown` (Task 5).
- Produces: route `/student/results` renders tabs `Results` / `Progress` synced to `?tab=progress`; `/student/progress` → `<Navigate to="/student/results?tab=progress" replace />`. Leaderboard stays at `/student/leaderboard/:examId`, linked from result detail (no nav item).

- [ ] **Step 1: Failing tests** — `/student/progress` redirects to `/student/results?tab=progress` and the Progress tab is selected; ResultsPage rows link to `${base}/exams/:id/results`; `SessionResultDialog` is a `dialog`; student exams page shows exam cards with StatusPill and countdown for upcoming; ExamInstructionsPage still lists all five palette states with their exact colours (assert computed `background-color` via style attr or class map unchanged).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Profile: read-only card (full name, username, role) from `useSession()` if trivially available, otherwise restyled placeholder (spec §9).
- [ ] **Step 4: Verify** — tests PASS; full suite, typecheck.
- [ ] **Step 5: Commit** — `feat(web): results and student area redesign`

---

### Task 12: Exam runner restyle, SEB check, change password, 404

**Files:**

- Modify: `src/features/exam-runner/ExamRunner.tsx` (markup/classes only), `src/features/seb/SebCheckPage.tsx`, `src/features/auth/ChangePasswordPage.tsx`, `src/components/PlaceholderPage.tsx`, `src/styles/index.css` (runner header tokens: `--color-exam-header` may move to `#1e1b4b`; palette tokens untouched)
- Test: existing `ExamRunner.test.tsx`, `runner-logic.test.ts`, `signals.test.ts` unchanged; add `src/styles/palette.test.ts`

**Interfaces:** none new.

- [ ] **Step 1: Failing test** `palette.test.ts` — reads `src/styles/index.css` as text (`fs.readFileSync`) and asserts each `--color-palette-*` line equals the Global Constraints values, and that `.exam-surface *` contains `animation: none !important` and `transition: none !important`. (Passes immediately if untouched — it is a guard; run it before and after the restyle.)
- [ ] **Step 2: Restyle runner**: display font for the header/title, 14px paper card radius, gradient-free calm header (`--color-exam-header`), new Button styles at `size="lg"`, palette grid unchanged in layout and colours. No new `transition-*`/`animate-*` classes inside the runner tree (`grep -n "transition\|animate" src/features/exam-runner/ExamRunner.tsx` → none added). Runner root keeps `exam-surface` and sets `data-theme="light"` so dark tokens never apply.
- [ ] **Step 3: Restyle** SEB check, change password (no portal links — covered by Task 4 test), 404.
- [ ] **Step 4: Verify** — `ExamRunner.test.tsx`, `runner-logic.test.ts`, `signals.test.ts`, `palette.test.ts` PASS; `git diff main -- src/features/exam-runner/*.ts` → empty; full suite, typecheck.
- [ ] **Step 5: Commit** — `feat(web): restyle exam runner and utility pages`

---

### Task 13: Command palette

**Files:**

- Create: `src/features/command/CommandPalette.tsx`, `src/features/command/useCommandHotkey.ts`
- Modify: `src/layouts/TopBar.tsx` (trigger), `src/layouts/AppShell.tsx` (mount)
- Test: `src/features/command/command.test.tsx`

**Interfaces:**

- Consumes: `filterNav`, nav arrays (Task 3), existing list endpoints `exams.list`, `students.list`, `questions.list` (whatever their current names in `lib/endpoints.ts` are), `hasPermission`.
- Produces: `CommandPalette({ portal, nav })`; `useCommandHotkey(onOpen: () => void)` — Ctrl+K / ⌘K, ignored while focus is in an input/textarea/contenteditable unless palette already open.

- [ ] **Step 1: Failing tests** — Ctrl+K opens `getByRole('dialog', { name: 'Search' })`; typing "ques" shows "Question Bank" page result and Enter navigates; typing ≥2 chars queries exams (debounced 250ms) and shows results that navigate to `${base}/exams/:id/overview`; students group absent when user lacks `student.view`; student portal shows only its nav pages (no entity search).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** with `cmdk` inside `Dialog`.
- [ ] **Step 4: Verify** — tests PASS; typecheck.
- [ ] **Step 5: Commit** — `feat(web): Ctrl+K command palette`

---

### Task 14: Final pass — dark mode, a11y, e2e

**Files:**

- Modify: any page with hard-coded colours (`grep -rnE "#[0-9a-fA-F]{6}|bg-white|text-black" src --include=*.tsx` outside runner → replace with tokens)
- Modify: `e2e/smoke.spec.ts` (update selectors for new login/shell)
- Modify: `docs/01-architecture.md` §4 only if it describes the old layout (one-paragraph update)

- [ ] **Step 1:** Run the grep above; replace hits with tokens. Re-run → only runner/palette hits remain.
- [ ] **Step 2:** Update `smoke.spec.ts` for new markup; add e2e: student login page has no link to `/staff/login` or `/admin/login`.
- [ ] **Step 3: Verify** — `pnpm --filter @exam/web test`, `typecheck`, `build` PASS; `pnpm --filter @exam/web test:e2e` PASS (needs API running per `docs/deployment.md`; if it can't run locally, report that explicitly).
- [ ] **Step 4: Manual check** at 375px, 768px, 1280px in light and dark: login ×3, each dashboard, students table, exam hub (each tab), runner (light only). Page never scrolls horizontally; focus ring visible; dialogs trap focus and close on Esc.
- [ ] **Step 5: Commit** — `chore(web): dark-mode token sweep, e2e updates`
