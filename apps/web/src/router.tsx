import { lazy, Suspense } from 'react';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom';
import { PlaceholderPage } from './components/PlaceholderPage';

/*
 * Four separate route trees (docs/01 §4). The exam runner is lazy-loaded so a
 * student machine never downloads the admin bundle, and so its layout can
 * diverge completely from the dashboard shell.
 *
 * These guards are UX only. Authorization is enforced server-side by the guard
 * chain — see docs/03 "Hard invariants".
 */
const ExamRunner = lazy(() => import('./features/exam-runner/ExamRunner'));

const router = createBrowserRouter([
  { path: '/', element: <Navigate to="/student/login" replace /> },

  // ── Authentication: one entry point per role ──────────────────────────
  {
    path: '/admin/login',
    element: <PlaceholderPage title="Administrator Sign In" phase="Phase 1" />,
  },
  { path: '/staff/login', element: <PlaceholderPage title="Staff Sign In" phase="Phase 1" /> },
  { path: '/student/login', element: <PlaceholderPage title="Student Sign In" phase="Phase 1" /> },

  // ── Role shells ───────────────────────────────────────────────────────
  { path: '/admin/*', element: <PlaceholderPage title="Administrator" phase="Phase 1" /> },
  { path: '/staff/*', element: <PlaceholderPage title="Staff" phase="Phase 1" /> },
  { path: '/student/*', element: <PlaceholderPage title="Student" phase="Phase 1" /> },

  // ── Exam runner: separate tree, separate chunk, separate visual language ──
  {
    path: '/exam/*',
    element: (
      <Suspense fallback={<div className="p-8 text-[var(--color-ink-muted)]">Loading…</div>}>
        <ExamRunner />
      </Suspense>
    ),
  },

  { path: '*', element: <PlaceholderPage title="Page not found" phase="" /> },
]);

export function AppRouter() {
  return <RouterProvider router={router} />;
}
