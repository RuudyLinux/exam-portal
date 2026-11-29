import type { ExamStatus } from '@exam/shared';

export const HUB_TABS = [
  'overview',
  'questions',
  'settings',
  'seb',
  'monitor',
  'results',
  'analytics',
] as const;

export type HubTab = (typeof HUB_TABS)[number];

export const HUB_TAB_LABEL: Record<HubTab, string> = {
  overview: 'Overview',
  questions: 'Questions',
  settings: 'Settings',
  seb: 'Safe Exam Browser',
  monitor: 'Monitor',
  results: 'Results',
  analytics: 'Analytics',
};

export function isHubTab(value: string | undefined): value is HubTab {
  return (HUB_TABS as readonly string[]).includes(value ?? '');
}

// SEB setup stays possible while an exam awaits review: it is machine
// configuration, not part of the submitted version.
const OPEN: ExamStatus[] = ['DRAFT', 'READY_FOR_PUBLICATION', 'PUBLISHED'];
const MONITORABLE: ExamStatus[] = ['PUBLISHED', 'LIVE'];
const HAS_RESULTS = (s: ExamStatus) => s === 'PUBLISHED' || s === 'LIVE' || s === 'CLOSED';

/**
 * Which tabs one exam shows. Mirrors exactly what the pages allowed before the
 * hub existed — ExamDetailPage (edit, SEB), MonitoringPage (live + opening
 * soon) and ResultsPage (anything past draft, not cancelled) — so the hub
 * changes where things are, never who may do what.
 */
export function visibleHubTabs(
  exam: { status: ExamStatus },
  can: (permission: string) => boolean,
): HubTab[] {
  const s = exam.status;
  const tabs: HubTab[] = ['overview', 'questions'];
  if (s === 'DRAFT' && can('exam.edit')) tabs.push('settings');
  if (OPEN.includes(s) && can('exam.seb_config')) tabs.push('seb');
  if (MONITORABLE.includes(s) && can('exam.monitor')) tabs.push('monitor');
  if (HAS_RESULTS(s) && can('result.view')) tabs.push('results', 'analytics');
  return tabs;
}
