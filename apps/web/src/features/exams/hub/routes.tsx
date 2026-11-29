import { Navigate, useLocation, useParams, type RouteObject } from 'react-router-dom';
import { ExamEditorPage } from '../ExamEditorPage';
import { ExamsPage } from '../ExamsPage';
import { ExamHubPage } from './ExamHubPage';
import type { HubTab } from './hubTabs';

/**
 * Old per-feature URLs keep working: each lands on the same exam's hub tab.
 * `param` names the route parameter the old URL used.
 */
export function HubRedirect({ tab, param }: { tab: HubTab; param: 'id' | 'examId' }) {
  const params = useParams();
  const { pathname } = useLocation();
  const id = params[param];
  // Stay in the portal the old URL was in (/admin or /staff).
  const portal = pathname.startsWith('/staff') ? 'staff' : 'admin';
  return <Navigate to={`/${portal}/exams/${id}/${tab}`} replace />;
}

/** Exam routes for one portal tree (admin or staff), mounted under its root. */
export function examHubRoutes(): RouteObject[] {
  return [
    { path: 'exams', element: <ExamsPage /> },
    { path: 'exams/new', element: <ExamEditorPage /> },
    { path: 'exams/:id/edit', element: <HubRedirect tab="settings" param="id" /> },
    { path: 'exams/:id', element: <Navigate to="overview" replace /> },
    { path: 'exams/:id/:tab', element: <ExamHubPage /> },
    { path: 'monitoring/:examId', element: <HubRedirect tab="monitor" param="examId" /> },
    { path: 'results/:examId', element: <HubRedirect tab="results" param="examId" /> },
    { path: 'results/:examId/analytics', element: <HubRedirect tab="analytics" param="examId" /> },
  ];
}
