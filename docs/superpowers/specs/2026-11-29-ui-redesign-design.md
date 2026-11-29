# UI Redesign — Design

Date: 2026-11-29
Scope: `apps/web` only. No API, database or shared-package changes unless noted.

## 1. Intent

The current UI works but looks plain and dated: a flat text sidebar, a thin component kit, every dialog hand-rolled, no top bar, no mobile layout. The owner wants a **full restructure** — new visual language _and_ new information architecture — that feels modern and creative, while keeping every existing capability and the exam runner's proven behaviour.

Success: an admin, staff member or student opening the app sees a polished, distinctive product; finds things faster (grouped nav, search, one page per exam); and nothing that works today breaks.

## 2. Goals, non-goals, anti-goals

**Goals**

- New design system (tokens, typography, components) in "clean modern + creative" style (§5).
- New app shell for Admin, Staff, Student: grouped icon sidebar, top bar, command search, responsive.
- Exam hub: all of one exam's views on one tabbed page.
- Status-first dashboards for each role.
- Three fully separate, individually branded login portals (§6).
- Dark mode for the management dashboards.
- Exam runner restyled to match — layout, behaviour and palette colours unchanged.

**Non-goals**

- No backend/API changes (one possible exception flagged in §6.4, out of scope by default).
- No new product features beyond what the structure needs (e.g. Profile page stays a placeholder unless trivial; see §9).
- No change to exam runner logic (`clock.ts`, `queue.ts`, `sync.ts`, `signals.ts`, `responses.ts`, `push.ts`, `useRunner.ts`).

**Anti-goals** (failure even if it "works")

- Any login page revealing, linking to, or switching to another role's login.
- Runner palette colours or their meanings changing; any animation/transition inside the runner.
- Regressions in existing tests' behaviour coverage (tests may be updated for new markup, not deleted to pass).
- Heavy UI kit that makes the app look generic (no MUI/Ant/Chakra theme look).
- Noticeably slower load on low-end lab machines.

## 3. Constraints

- Stack stays: React 18, Vite 6, Tailwind v4 (`@theme` tokens in `src/styles/index.css`), React Router 6, TanStack Query, Zustand.
- Runner palette tokens (`--color-palette-*`) are load-bearing: students are taught them on the instructions screen. Values stay identical.
- `.exam-surface` rule (no animation/transition) stays.
- Runner remains light-only.
- Route-level auth is usability only (`RequireAuth.tsx` comment); real enforcement is API-side and stays so.
- Existing UI tests query by role/text (`@testing-library`). Keep accessible names stable where practical; update tests where labels deliberately change.
- Must run on-premise with no internet: fonts and icons **self-hosted / bundled**, no Google Fonts CDN at runtime.

## 4. Approaches considered

1. **Foundation first, then migrate area by area (chosen).** Build tokens → primitives → shell, then move feature areas one at a time. App runs and tests pass after every stage. Lowest risk, reviewable steps.
2. **Parallel `/v2` app, cut over at the end.** Rejected: duplicates every page, large risky cutover, two codebases to keep in sync during the work.
3. **Restyle existing pages in place, no new components.** Rejected: cannot deliver the restructure (exam hub, data tables, drawers) and keeps duplicated dialog code.

Owner handed the "how" to Claude; approach 1 is Claude's call.

## 5. Visual language

Base: style A ("clean modern, light") with a creative layer. Approved via mockups.

- **Type:** headings/display in _Plus Jakarta Sans_ (700/800); body/UI in _Inter_; numbers `tabular-nums`. Both self-hosted (`@fontsource` packages or files in `public/fonts`).
- **Colour:** neutral slate surfaces; brand indigo `#4f46e5` → violet `#7c3aed` gradient for primary buttons, hero cards, logo mark, active accents. Status colours (success/warning/danger/info) kept semantic.
- **Surfaces:** white cards, 14px radius, soft layered shadow + hairline border; top bar translucent with backdrop blur.
- **Motion:** subtle (150–200ms) hover/enter transitions in dashboards; pulsing green dot for anything LIVE; respects `prefers-reduced-motion`. **None in runner.**
- **Details:** sparkline trends on stat cards where data exists; illustrated/emoji-icon empty states; icons via `lucide-react`.
- **Dark mode:** dashboards and login pages only. Toggle in user menu; default follows OS; choice persisted in `localStorage` (try/catch). Implemented by redefining tokens under `[data-theme="dark"]` / `prefers-color-scheme`.
- **Runner:** adopts new fonts, radii, header styling and button styles; keeps its own layout, larger hit targets, palette colours, light-only, zero motion.

## 6. Login portals — strictly separate

Owner requirement: a student must never see the staff or admin login; staff never sees student/admin; admin never sees student/staff.

### 6.1 Rules

- Three routes stay: `/student/login`, `/staff/login`, `/admin/login`. `/` keeps redirecting to `/student/login`.
- **No role tabs, no role switcher, no "Are you staff? Sign in here" link**, no mention of other portals anywhere on a login page, its footer, the 404 page, or the change-password page.
- Each portal has its own identity so they don't look like one page with a swapped label:
  - **Student** — indigo/violet mesh gradient, friendly tagline, field label "Enrollment number".
  - **Staff** — teal/blue gradient, "Staff portal", field label "Staff username".
  - **Admin** — dark slate, minimal, no marketing copy, "Administration".
    (Field labels: confirm which identifier each role actually uses — see §9.)
- Each portal sets its own `document.title` and favicon tint.

### 6.2 Fix existing cross-portal leak

`DashboardLayout` sign-out currently navigates to `/`, which redirects to the **student** login — so staff and admins land on the student portal after signing out. Sign-out must go to the signed-out user's **own** portal login (`/admin/login`, `/staff/login`, `/student/login`).

Also audit: `RequireAuth` wrong-role redirect (already sends to the user's own portal — keep), change-password page back/cancel links, session-expiry redirects in `lib/api.ts`, 404 page.

### 6.3 Code separation

Lazy-load each login page as its own chunk (`React.lazy`) so the student portal does not download admin/staff login UI. Note honestly: route path strings still exist in the shared JS bundle; this is UI separation, not secrecy. Real protection remains role-specific API endpoints (`/auth/{role}/login`), unchanged.

### 6.4 Optional, out of scope by default

Network-level restriction (e.g. nginx allow-list for `/admin/*` and `/api/auth/admin/*` to staff-room IPs). Mentioned for the owner; not built unless requested.

## 7. Information architecture

### 7.1 Shell (Admin / Staff / Student)

- **Sidebar** (collapsible to icons on desktop, slide-over drawer under `lg`): logo mark, grouped sections, lucide icon per item, live-count badges, permission filtering as today (`hasPermission`).
- **Top bar:** breadcrumbs (derived from route), command palette trigger (`Ctrl/⌘+K`), alerts bell (security events count, admin/staff with `security.view`), user menu (name, role, theme toggle, change password, sign out).
- **Command palette** (`cmdk`): navigate to any nav page; search exams, students, questions via existing list endpoints (debounced). Results limited to what the user's permissions allow.

### 7.2 Admin nav

| Group      | Items                                     |
| ---------- | ----------------------------------------- |
| Overview   | Dashboard                                 |
| People     | Students · Staff · Classes & Subjects     |
| Assessment | Question Bank · Examinations              |
| Live       | Monitoring (live badge) · Security Events |
| Insights   | Results & Analytics                       |
| Settings   | System                                    |

### 7.3 Staff nav

Overview: Dashboard · People: My Students · Assessment: Question Bank, Examinations · Live: Monitoring, Security Events · Insights: Results & Analytics. Permission gating unchanged.

### 7.4 Student nav

Home · Exams · Results (tabs: Results / Progress) · Profile. On mobile, a bottom tab bar replaces the sidebar.

### 7.5 Exam hub

One page per exam: `/{admin|staff}/exams/:id/:tab?`

Header: title, status pill (Draft / Published / Live with pulse / Closed / Results released), meta line (class, duration, question count, schedule), primary actions (Edit, Open monitor, Publish, etc. — whatever `ExamDetailPage` offers today).

Tabs (shown only when permitted and meaningful for the exam's state):
`Overview` · `Questions` (blueprint) · `Settings` (editor) · `Safe Exam Browser` · `Monitor` · `Results` · `Analytics`

- Overview = lifecycle timeline + key counts + recent activity.
- Existing page components are re-hosted as tab content, not rewritten logic: `ExamDetailPage` parts, `BlueprintBuilder`, `ExamEditorPage` form, `SebPanel`, `ExamMonitorPage`, `ExamResultsPage`, `ExamAnalyticsPage`.
- `/exams/new` stays a standalone creation page (wizard-style steps), landing in the hub on save.
- **Redirects** (old URLs keep working):
  - `exams/:id/edit` → `exams/:id/settings`
  - `monitoring/:examId` → `exams/:examId/monitor`
  - `results/:examId` → `exams/:examId/results`
  - `results/:examId/analytics` → `exams/:examId/analytics`
- Top-level `Monitoring` and `Results & Analytics` pages remain as **lists** (live exams; exams with results) whose rows open the hub on the right tab.

### 7.6 Dashboards

- **Admin:** live-exam strip (pulse, started/total, time left, flags) → "Needs attention" (flagged sessions, exams awaiting result release, drafts near schedule) → stat cards with sparklines → existing `OverviewPanel` analytics, restyled.
- **Staff:** same pattern scoped to their exams/classes.
- **Student:** gradient "Next exam" hero card with countdown and primary action (instructions / start when open), quick stats (average, trend), recent results, encouraging empty states.

Data comes from endpoints already used by the current dashboards and list pages; where a "needs attention" item has no existing data source, omit it rather than add an API (builder's call, note what was omitted).

### 7.7 Other screens

All remaining pages (Students, Staff, Academics, Question Bank, Security Events, System, Student exam list/instructions/submission/results/review/leaderboard, SEB check, change password, 404) move to the new shell and components with layout improvements; behaviour unchanged.

## 8. Component system

New in `src/components/ui/` (Radix primitives where noted, styled with Tailwind tokens, shadcn-style "own the code"):

Button (variants incl. gradient primary, icon-only), Input/Select/Textarea/Checkbox/Switch fields, Card, StatCard (with sparkline), Badge/StatusPill (incl. live pulse), Alert, **Dialog** (Radix), **Drawer/Sheet** (Radix Dialog), **Tabs** (Radix, URL-synced), **DropdownMenu** (Radix), **Tooltip** (Radix), **Toast** (Radix or `sonner`), **DataTable** (search, column filters, sort, server pagination, empty/loading/error states, row actions), Pagination, EmptyState (with icon/illustration), Skeleton loaders, PageHeader (with breadcrumbs slot), CommandPalette (`cmdk`), ThemeToggle.

Existing hand-rolled dialogs (`StaffPermissionsDialog`, `StudentImportDialog`, `QuestionEditorDialog`, `QuestionImportDialog`, `SessionResultDialog`) and `SessionDrawer` migrate to Dialog/Drawer.

New dependencies (exact versions pinned at install): `@radix-ui/react-*` (dialog, dropdown-menu, tabs, tooltip, toast or `sonner`), `lucide-react`, `cmdk`, `@fontsource-variable/inter`, `@fontsource/plus-jakarta-sans`, optionally `clsx` + `tailwind-merge`.

## 9. Open points for the builder / owner

- Student login identifier label: "Enrollment number" vs "Username" — use whatever the student import actually stores as username (check `StudentImportDialog` / API). Same check for staff.
- Profile page: currently a placeholder. Keep placeholder in new style unless a read-only profile (name, class, username) is achievable from existing session data — builder's call.
- Exact sparkline data: use only series obtainable from existing analytics endpoints; otherwise show stat without sparkline.

### Settled after builder check (Claude's calls)

- **Hub tab visibility/editability per exam state:** mirror exactly what `ExamDetailPage` and `ExamEditorPage` allow today in each state (Draft / Published / Live / Closed / Results released). No permission or editability rule changes; the hub only re-hosts. Tab guards and tests derive from those existing rules.
- **Dark mode scope:** all management shells **and** the student area (home, shell, bottom tab bar, exams, results, progress, review, leaderboard) plus login pages. Not the exam runner. Token layer and every primitive must be dark-ready from stage 1.
- **Student leaderboard:** stays a per-exam link from the student result pages (`leaderboard/:examId`); no nav item.
- **Exam Overview "recent activity":** show only if an existing endpoint supplies it; otherwise omit. No API change, no client-side fabrication.
- Work happens on a feature branch; unrelated uncommitted files (`apps/api/package.json`, `start.bat`, `stop.bat`) are left untouched.

## 10. Delivery stages (each ends green: typecheck, unit tests, build)

1. Tokens, fonts, dark-mode plumbing, `components/ui` primitives.
2. App shell (sidebar, top bar, breadcrumbs, user menu, responsive drawer, command palette skeleton).
3. Login portals (three branded pages, lazy chunks) + sign-out/redirect leak fixes.
4. Dashboards (admin, staff, student).
5. People: Students, Staff, Academics (DataTable, dialogs).
6. Question Bank + question dialogs.
7. Exam hub + redirects + exam creation flow.
8. Monitoring list, Security Events, System.
9. Results & Analytics list; student results/progress/review/leaderboard; remaining student pages.
10. Exam runner restyle (no logic change), SEB check, change password, 404; command palette search; final a11y + dark-mode pass; Playwright e2e run.

## 11. Verification

- `pnpm --filter @exam/web typecheck`, `test`, `build` green after every stage.
- Existing UI test suites updated only for markup/label changes; coverage preserved.
- New tests: login pages contain no link/text to other portals; sign-out lands on own portal; old exam URLs redirect to hub tabs; tabs respect permissions; theme toggle persists.
- Runner: existing `ExamRunner.test.tsx`, `runner-logic.test.ts`, `signals.test.ts` pass unmodified in logic; palette token values diffed unchanged.
- Manual check at 375px, 768px, 1280px+, light and dark.
