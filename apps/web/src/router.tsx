import { lazy, Suspense } from 'react';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom';

import { PlaceholderPage } from './components/PlaceholderPage';
import { RequireAuth } from './components/RequireAuth';
import { AppShell } from './layouts/AppShell';
import { ADMIN_NAV, STAFF_NAV, STUDENT_NAV } from './layouts/nav';
import { ChangePasswordPage } from './features/auth/ChangePasswordPage';
import { AdminDashboard } from './features/admin/dashboard/AdminDashboard';
import { StudentsPage } from './features/admin/students/StudentsPage';
import { StaffPage } from './features/admin/staff/StaffPage';
import { AcademicsPage } from './features/admin/academics/AcademicsPage';
import { QuestionBankPage } from './features/questions/QuestionBankPage';
import { ExamsPage } from './features/exams/ExamsPage';
import { ExamEditorPage } from './features/exams/ExamEditorPage';
import { ExamDetailPage } from './features/exams/ExamDetailPage';
import { ResultsPage } from './features/results/ResultsPage';
import { ExamResultsPage } from './features/results/ExamResultsPage';
import {
  StudentResultDetailPage,
  StudentResultsPage,
  StudentReviewPage,
} from './features/student/StudentResultsPages';
import { SystemPage } from './features/admin/system/SystemPage';
import { SebCheckPage } from './features/seb/SebCheckPage';
import { MonitoringPage } from './features/monitoring/MonitoringPage';
import { ExamMonitorPage } from './features/monitoring/ExamMonitorPage';
import { SecurityEventsPage } from './features/monitoring/SecurityEventsPage';
import { StaffDashboard } from './features/staff/StaffDashboard';
import { StudentExamsPage } from './features/student/StudentExamsPage';
import { ExamInstructionsPage } from './features/student/ExamInstructionsPage';
import { SubmissionPage } from './features/student/SubmissionPage';
import { StudentDashboard } from './features/student/StudentDashboard';
import { ExamAnalyticsPage } from './features/analytics/ExamAnalyticsPage';
import {
  StudentLeaderboardPage,
  StudentProgressPage,
} from './features/student/StudentProgressPages';

/*
 * Four route trees (docs/01 §4). The exam runner is lazy-loaded into its own
 * chunk so a student machine never downloads the admin bundle, and so its
 * layout can diverge completely from the dashboard shell.
 *
 * Every guard here is a usability control. Authorization lives in the API.
 */
const ExamRunner = lazy(() => import('./features/exam-runner/ExamRunner'));

// Each portal's login is its own chunk: the student entrance never downloads
// the staff or administration sign-in screens.
const StudentLoginPage = lazy(() => import('./features/auth/StudentLoginPage'));
const StaffLoginPage = lazy(() => import('./features/auth/StaffLoginPage'));
const AdminLoginPage = lazy(() => import('./features/auth/AdminLoginPage'));

/** Neutral while a login chunk loads — no portal name or link. */
const portal = (page: JSX.Element) => (
  <Suspense fallback={<div className="bg-surface min-h-full" />}>{page}</Suspense>
);

const soon = (title: string, phase: string) => <PlaceholderPage title={title} phase={phase} />;

const router = createBrowserRouter([
  { path: '/', element: <Navigate to="/student/login" replace /> },

  { path: '/admin/login', element: portal(<AdminLoginPage />) },
  { path: '/staff/login', element: portal(<StaffLoginPage />) },
  { path: '/student/login', element: portal(<StudentLoginPage />) },
  { path: '/change-password', element: <ChangePasswordPage /> },
  // Public: opened inside Safe Exam Browser on a lab machine to confirm it satisfies an exam.
  { path: '/seb-check/:examId', element: <SebCheckPage /> },

  {
    path: '/admin',
    element: (
      <RequireAuth role="ADMIN">
        <AppShell portal="admin" nav={ADMIN_NAV} />
      </RequireAuth>
    ),
    children: [
      { index: true, element: <AdminDashboard /> },
      { path: 'students', element: <StudentsPage /> },
      { path: 'staff', element: <StaffPage /> },
      { path: 'academics', element: <AcademicsPage /> },
      { path: 'questions', element: <QuestionBankPage /> },
      { path: 'exams', element: <ExamsPage /> },
      { path: 'exams/new', element: <ExamEditorPage /> },
      { path: 'exams/:id', element: <ExamDetailPage /> },
      { path: 'exams/:id/edit', element: <ExamEditorPage /> },
      { path: 'monitoring', element: <MonitoringPage /> },
      { path: 'monitoring/:examId', element: <ExamMonitorPage /> },
      { path: 'results', element: <ResultsPage /> },
      { path: 'results/:examId', element: <ExamResultsPage /> },
      { path: 'results/:examId/analytics', element: <ExamAnalyticsPage /> },
      { path: 'security', element: <SecurityEventsPage /> },
      { path: 'system', element: <SystemPage /> },
    ],
  },

  {
    path: '/staff',
    element: (
      <RequireAuth role="STAFF">
        <AppShell portal="staff" nav={STAFF_NAV} />
      </RequireAuth>
    ),
    children: [
      { index: true, element: <StaffDashboard /> },
      { path: 'students', element: <StudentsPage /> },
      { path: 'questions', element: <QuestionBankPage /> },
      { path: 'exams', element: <ExamsPage /> },
      { path: 'exams/new', element: <ExamEditorPage /> },
      { path: 'exams/:id', element: <ExamDetailPage /> },
      { path: 'exams/:id/edit', element: <ExamEditorPage /> },
      { path: 'monitoring', element: <MonitoringPage /> },
      { path: 'monitoring/:examId', element: <ExamMonitorPage /> },
      { path: 'security', element: <SecurityEventsPage /> },
      { path: 'results', element: <ResultsPage /> },
      { path: 'results/:examId', element: <ExamResultsPage /> },
      { path: 'results/:examId/analytics', element: <ExamAnalyticsPage /> },
    ],
  },

  {
    path: '/student',
    element: (
      <RequireAuth role="STUDENT">
        <AppShell portal="student" nav={STUDENT_NAV} />
      </RequireAuth>
    ),
    children: [
      { index: true, element: <StudentDashboard /> },
      { path: 'exams', element: <StudentExamsPage /> },
      { path: 'exams/:id', element: <ExamInstructionsPage /> },
      { path: 'submissions/:sessionId', element: <SubmissionPage /> },
      { path: 'results', element: <StudentResultsPage /> },
      { path: 'results/:sessionId', element: <StudentResultDetailPage /> },
      { path: 'results/:sessionId/review', element: <StudentReviewPage /> },
      { path: 'progress', element: <StudentProgressPage /> },
      { path: 'leaderboard/:examId', element: <StudentLeaderboardPage /> },
      { path: 'profile', element: soon('Profile', 'Phase 2') },
    ],
  },

  {
    path: '/exam/:sessionId',
    element: (
      <RequireAuth role="STUDENT">
        <Suspense fallback={<div className="text-ink-muted p-8">Loading…</div>}>
          <ExamRunner />
        </Suspense>
      </RequireAuth>
    ),
  },

  { path: '*', element: <PlaceholderPage title="Page not found" phase="" /> },
]);

export function AppRouter() {
  return <RouterProvider router={router} />;
}
