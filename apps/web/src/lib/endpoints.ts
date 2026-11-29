import type {
  AuthenticatedUser,
  CreateExportInput,
  ExportJobView,
  SaveResponseInput,
  SessionClock,
  SessionStatusValue,
  SessionSummary,
  SessionView,
  StudentResponseState,
  ImportPreview,
  LoginInput,
  Paginated,
  PermissionDef,
  PublicationSettings,
  UserRole,
} from '@exam/shared';
import { apiDownload, apiFetch } from './api';
import type { SaveOutcome } from '../features/exam-runner/queue';

const LOGIN_PATH: Record<UserRole, string> = {
  ADMIN: '/auth/admin/login',
  STAFF: '/auth/staff/login',
  STUDENT: '/auth/student/login',
};

export const auth = {
  login: (role: UserRole, body: LoginInput) =>
    apiFetch<{ user: AuthenticatedUser }>(LOGIN_PATH[role], { method: 'POST', body }),
  me: () => apiFetch<{ user: AuthenticatedUser }>('/auth/me'),
  csrf: () => apiFetch<{ csrf: string | null }>('/auth/csrf'),
  logout: () => apiFetch<void>('/auth/logout', { method: 'POST' }),
  changePassword: (body: {
    currentPassword: string;
    newPassword: string;
    confirmPassword: string;
  }) => apiFetch<void>('/auth/change-password', { method: 'POST', body }),
};

export interface StudentRow {
  id: string;
  studentCode: string;
  rollNo: string | null;
  admissionYear: number | null;
  class: { id: number; name: string; academicYear: string } | null;
  batch: { id: number; name: string } | null;
  user: {
    id: string;
    username: string;
    email: string | null;
    fullName: string;
    phone: string | null;
    status: 'ACTIVE' | 'INACTIVE' | 'SUSPENDED';
    lastLoginAt: string | null;
    mustChangePassword: boolean;
  };
}

export interface StaffRow {
  id: string;
  employeeCode: string;
  department: string | null;
  designation: string | null;
  user: StudentRow['user'];
  subjectAssignments: { subject: { id: number; name: string; code: string } }[];
  batchAssignments: { batch: { id: number; name: string; classId: number } }[];
}

export interface ClassRow {
  id: number;
  name: string;
  academicYear: string;
  _count: { students: number; batches: number };
}

export interface BatchRow {
  id: number;
  name: string;
  classId: number;
  class: { id: number; name: string; academicYear: string };
  _count: { students: number };
}

export interface SubjectRow {
  id: number;
  code: string;
  name: string;
  isActive: boolean;
  _count: { chapters: number; questions: number };
}

const qs = (params: Record<string, string | number | undefined>): string => {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') search.set(k, String(v));
  }
  const s = search.toString();
  return s ? `?${s}` : '';
};

export const students = {
  list: (params: {
    page?: number;
    limit?: number;
    q?: string;
    batchId?: number;
    classId?: number;
  }) => apiFetch<Paginated<StudentRow>>(`/students${qs(params)}`),
  get: (id: string) => apiFetch<StudentRow>(`/students/${id}`),
  create: (body: unknown) =>
    apiFetch<{ student: StudentRow; temporaryPassword?: string }>('/students', {
      method: 'POST',
      body,
    }),
  update: (id: string, body: unknown) =>
    apiFetch<StudentRow>(`/students/${id}`, { method: 'PATCH', body }),
  deactivate: (id: string) => apiFetch<void>(`/students/${id}`, { method: 'DELETE' }),
  resetPassword: (id: string) =>
    apiFetch<{ temporaryPassword: string }>(`/students/${id}/reset-password`, { method: 'POST' }),
};

export const staff = {
  list: (params: { page?: number; limit?: number; q?: string }) =>
    apiFetch<Paginated<StaffRow>>(`/staff${qs(params)}`),
  create: (body: unknown) =>
    apiFetch<{ staff: StaffRow; temporaryPassword?: string }>('/staff', { method: 'POST', body }),
  update: (id: string, body: unknown) =>
    apiFetch<StaffRow>(`/staff/${id}`, { method: 'PATCH', body }),
  deactivate: (id: string) => apiFetch<void>(`/staff/${id}`, { method: 'DELETE' }),
  setAssignments: (id: string, body: { subjectIds: number[]; batchIds: number[] }) =>
    apiFetch<StaffRow>(`/staff/${id}/assignments`, { method: 'PUT', body }),
  getPermissions: (id: string) => apiFetch<{ granted: string[] }>(`/staff/${id}/permissions`),
  setPermissions: (id: string, granted: string[]) =>
    apiFetch<{ granted: string[] }>(`/staff/${id}/permissions`, {
      method: 'PUT',
      body: { granted },
    }),
};

export const academics = {
  classes: () => apiFetch<ClassRow[]>('/classes'),
  createClass: (body: unknown) => apiFetch<ClassRow>('/classes', { method: 'POST', body }),
  deleteClass: (id: number) => apiFetch<void>(`/classes/${id}`, { method: 'DELETE' }),

  batches: (classId?: number) => apiFetch<BatchRow[]>(`/batches${qs({ classId })}`),
  createBatch: (body: unknown) => apiFetch<BatchRow>('/batches', { method: 'POST', body }),
  deleteBatch: (id: number) => apiFetch<void>(`/batches/${id}`, { method: 'DELETE' }),

  subjects: () => apiFetch<SubjectRow[]>('/subjects'),
  createSubject: (body: unknown) => apiFetch<SubjectRow>('/subjects', { method: 'POST', body }),
  deleteSubject: (id: number) => apiFetch<void>(`/subjects/${id}`, { method: 'DELETE' }),
};

export const rbac = {
  permissions: () =>
    apiFetch<{ modules: string[]; permissions: PermissionDef[] }>('/rbac/permissions'),
};

export const imports = {
  students: (file: File, commit: boolean) => {
    const form = new FormData();
    form.append('file', file);
    return apiFetch<ImportPreview>(`/students/import${qs({ commit: String(commit) })}`, {
      method: 'POST',
      formData: form,
    });
  },
};

export interface ChapterRow {
  id: number;
  subjectId: number;
  name: string;
  sortOrder: number;
}

export interface TopicRow {
  id: number;
  chapterId: number;
  name: string;
}

export type QuestionStatusValue = 'DRAFT' | 'ACTIVE' | 'RETIRED';

export interface QuestionListRow {
  id: string;
  subjectId: number;
  chapterId: number | null;
  topicId: number | null;
  type: 'SINGLE_CORRECT' | 'MULTI_CORRECT';
  difficulty: 'EASY' | 'MEDIUM' | 'HARD';
  body: string;
  defaultMarks: string;
  defaultNegativeMarks: string;
  status: QuestionStatusValue;
  version: number;
  subject: { id: number; code: string; name: string };
  chapter: { id: number; name: string } | null;
  topic: { id: number; name: string } | null;
  _count: { options: number };
}

export interface QuestionDetail extends Omit<QuestionListRow, '_count'> {
  imagePath: string | null;
  explanation: string | null;
  options: { id: string; body: string; imagePath: string | null; isCorrect: boolean }[];
}

export interface QuestionStats {
  total: number;
  byStatus: { status: QuestionStatusValue; count: number }[];
  byDifficulty: { difficulty: string; count: number }[];
  bySubject: { subjectId: number; status: QuestionStatusValue; count: number }[];
}

export interface QuestionFilters {
  page?: number;
  limit?: number;
  q?: string;
  subjectId?: number;
  chapterId?: number;
  difficulty?: string;
  status?: string;
  type?: string;
}

export const curriculum = {
  chapters: (subjectId: number) => apiFetch<ChapterRow[]>(`/chapters${qs({ subjectId })}`),
  topics: (chapterId: number) => apiFetch<TopicRow[]>(`/topics${qs({ chapterId })}`),
};

export const questions = {
  list: (params: QuestionFilters) =>
    apiFetch<Paginated<QuestionListRow>>(`/questions${qs({ ...params })}`),
  get: (id: string) => apiFetch<QuestionDetail>(`/questions/${id}`),
  stats: () => apiFetch<QuestionStats>('/questions/stats'),
  create: (body: unknown) => apiFetch<QuestionDetail>('/questions', { method: 'POST', body }),
  update: (id: string, body: unknown) =>
    apiFetch<QuestionDetail>(`/questions/${id}`, { method: 'PUT', body }),
  remove: (id: string) => apiFetch<void>(`/questions/${id}`, { method: 'DELETE' }),
  duplicate: (id: string) =>
    apiFetch<QuestionDetail>(`/questions/${id}/duplicate`, { method: 'POST' }),
  approve: (id: string) => apiFetch<QuestionDetail>(`/questions/${id}/approve`, { method: 'POST' }),
  retire: (id: string) => apiFetch<QuestionDetail>(`/questions/${id}/retire`, { method: 'POST' }),
  uploadImage: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return apiFetch<{ path: string }>('/questions/images', { method: 'POST', formData: form });
  },
  importZip: (file: File, commit: boolean) => {
    const form = new FormData();
    form.append('file', file);
    return apiFetch<ImportPreview>(`/questions/import${qs({ commit: String(commit) })}`, {
      method: 'POST',
      formData: form,
    });
  },
};

export const questionImageUrl = (name: string): string => `/api/v1/media/questions/${name}`;

// ── examinations ────────────────────────────────────────────────────────────

export type ExamStatusValue =
  'DRAFT' | 'READY_FOR_PUBLICATION' | 'PUBLISHED' | 'LIVE' | 'CLOSED' | 'CANCELLED' | 'REJECTED';

export type SubmissionOutcomeValue =
  'PENDING' | 'PUBLISHED' | 'RETURNED' | 'REJECTED' | 'INVALIDATED';

/** One submitted version of an exam (publication handoff history). */
export interface ExamSubmissionRow {
  id: string;
  version: number;
  submittedAt: string;
  outcome: SubmissionOutcomeValue;
  decidedAt: string | null;
  decisionNote: string | null;
  fingerprint: string;
  submittedBy: { id: string; fullName: string; role: string } | null;
  decidedBy: { id: string; fullName: string } | null;
  /** Groups that differ from the previous version; null for the first. */
  changedFromPrevious?: string[] | null;
}

export interface ExamListRow {
  id: string;
  name: string;
  type: string;
  status: ExamStatusValue;
  durationMinutes: number;
  windowStart: string;
  windowEnd: string;
  totalQuestions: number;
  totalMarks: string;
  createdBy: { id: string; fullName: string };
  _count: { eligibleStudents: number };
  /** The latest returned, invalidated or rejected version, for its author. */
  latestDecision?: {
    version: number;
    outcome: 'RETURNED' | 'REJECTED' | 'INVALIDATED';
    decidedAt: string | null;
    decidedBy: { id: string; fullName: string } | null;
  } | null;
  /** Set while the exam awaits publication review. */
  pendingSubmission?: {
    version: number;
    submittedAt: string;
    submittedBy: { id: string; fullName: string } | null;
  } | null;
}

export interface ExamRule {
  id?: string;
  subjectId: number;
  chapterId: number | null;
  difficulty: 'EASY' | 'MEDIUM' | 'HARD' | null;
  questionCount: number;
  marksOverride: string | null;
  negativeOverride: string | null;
  subject?: { id: number; code: string; name: string };
  chapter?: { id: number; name: string } | null;
}

export interface ExamDetail extends Omit<ExamListRow, 'createdBy'> {
  createdById: string | null;
  description: string | null;
  instructions: string | null;
  maxAttempts: number;
  passMarks: string;
  defaultMarks: string;
  defaultNegativeMarks: string;
  multiCorrectPolicy: 'ALL_OR_NOTHING' | 'PARTIAL_CREDIT';
  randomizeQuestions: boolean;
  randomizeOptions: boolean;
  allowBackNavigation: boolean;
  resultVisibility: 'IMMEDIATE' | 'AFTER_WINDOW' | 'MANUAL' | 'HIDDEN';
  showCorrectAnswers: boolean;
  showLeaderboard: boolean;
  requireSeb: boolean;
  cancelReason: string | null;
  blueprintRules: ExamRule[];
  assignments: { id: string; targetType: 'STUDENT' | 'BATCH' | 'CLASS'; targetId: string }[];
  _count: { eligibleStudents: number; sessions: number };
}

export interface RuleCheckRow {
  index: number;
  requested: number;
  available: number;
  assigned: number;
  ok: boolean;
  message: string | null;
}

export interface BlueprintCheckResult {
  feasible: boolean;
  totalQuestions: number;
  totalMarks: number;
  rules: RuleCheckRow[];
}

export interface ExamPreview {
  seed: string;
  totalMarks: number;
  questions: {
    position: number;
    questionId: string;
    marks: number;
    negativeMarks: number;
    body: string;
    imagePath: string | null;
    type: string;
    subject: { code: string; name: string };
    options: { id: string; body: string; isCorrect: boolean }[];
  }[];
}

export interface EligibleStudent {
  id: string;
  studentCode: string;
  rollNo: string | null;
  batch: { id: number; name: string } | null;
  user: { fullName: string };
}

export const exams = {
  list: (params: { page?: number; limit?: number; q?: string; status?: string }) =>
    apiFetch<Paginated<ExamListRow>>(`/exams${qs({ ...params })}`),
  get: (id: string) => apiFetch<ExamDetail>(`/exams/${id}`),
  create: (body: unknown) => apiFetch<ExamDetail>('/exams', { method: 'POST', body }),
  update: (id: string, body: unknown) =>
    apiFetch<ExamDetail>(`/exams/${id}`, { method: 'PATCH', body }),
  remove: (id: string) => apiFetch<void>(`/exams/${id}`, { method: 'DELETE' }),
  setBlueprint: (id: string, rules: unknown[]) =>
    apiFetch<ExamDetail>(`/exams/${id}/blueprint`, { method: 'PUT', body: { rules } }),
  checkRules: (rules: unknown[], defaultMarks: number) =>
    apiFetch<BlueprintCheckResult>('/exams/blueprint/check', {
      method: 'POST',
      body: { rules, defaultMarks },
    }),
  validate: (id: string) =>
    apiFetch<BlueprintCheckResult>(`/exams/${id}/blueprint/validate`, { method: 'POST' }),
  setAssignments: (id: string, targets: { type: string; id: string }[]) =>
    apiFetch<unknown>(`/exams/${id}/assignments`, { method: 'PUT', body: { targets } }),
  eligible: (id: string, page = 1) =>
    apiFetch<Paginated<EligibleStudent>>(`/exams/${id}/eligible-students${qs({ page })}`),
  preview: (id: string) => apiFetch<ExamPreview>(`/exams/${id}/preview`, { method: 'POST' }),
  publish: (id: string) => apiFetch<ExamDetail>(`/exams/${id}/publish`, { method: 'POST' }),
  submit: (id: string) => apiFetch<ExamDetail>(`/exams/${id}/submit`, { method: 'POST' }),
  returnForChanges: (id: string, feedback: string) =>
    apiFetch<ExamDetail>(`/exams/${id}/return`, { method: 'POST', body: { feedback } }),
  reject: (id: string, reason: string) =>
    apiFetch<ExamDetail>(`/exams/${id}/reject`, { method: 'POST', body: { reason } }),
  submissions: (id: string) => apiFetch<ExamSubmissionRow[]>(`/exams/${id}/submissions`),
  publicationSettings: () => apiFetch<PublicationSettings>('/system/settings/publication'),
  setPublicationSettings: (body: PublicationSettings) =>
    apiFetch<PublicationSettings>('/system/settings/publication', { method: 'PUT', body }),
  cancel: (id: string, reason: string) =>
    apiFetch<ExamDetail>(`/exams/${id}/cancel`, { method: 'POST', body: { reason } }),
};

export const allChapters = () => apiFetch<ChapterRow[]>('/chapters');

// ── student exam runtime ────────────────────────────────────────────────────

export interface StudentExamRow {
  examId: string;
  name: string;
  type: string;
  durationMinutes: number;
  totalQuestions: number;
  totalMarks: number;
  windowStart: string;
  windowEnd: string;
  maxAttempts: number;
  attemptsUsed: number;
  attemptsLeft: number;
  phase: 'UPCOMING' | 'AVAILABLE' | 'IN_PROGRESS' | 'COMPLETED' | 'MISSED';
  activeSessionId: string | null;
  lastSessionId: string | null;
  resultsReleased: boolean;
}

export interface ExamInstructions extends StudentExamRow {
  instructions: string | null;
  marking: { correct: number; incorrect: number; multiCorrectPolicy: string };
  allowBackNavigation: boolean;
  requireSeb: boolean;
}

export const studentExams = {
  list: () => apiFetch<StudentExamRow[]>('/student/exams'),
  instructions: (examId: string) =>
    apiFetch<ExamInstructions>(`/student/exams/${examId}/instructions`),
};

export const examSession = {
  start: (examId: string) =>
    apiFetch<{ sessionId: string; resumed: boolean }>('/exam-session/start', {
      method: 'POST',
      body: { examId },
    }),
  view: (id: string, signal?: AbortSignal) =>
    apiFetch<SessionView>(`/exam-session/${id}`, { signal }),
  clock: (id: string) =>
    apiFetch<SessionClock & { status: SessionStatusValue }>(`/exam-session/${id}/clock`),
  bulk: (id: string, responses: SaveResponseInput[]) =>
    apiFetch<{ results: (SaveOutcome & { current?: StudentResponseState })[] }>(
      `/exam-session/${id}/response/bulk`,
      { method: 'POST', body: { responses } },
    ),
  heartbeat: (id: string, counts: { answered: number; unanswered: number; marked: number }) =>
    apiFetch<SessionClock & { status: SessionStatusValue; securityEventCount?: number }>(
      `/exam-session/${id}/heartbeat`,
      {
        method: 'POST',
        body: counts,
      },
    ),
  event: (id: string, type: string, details?: Record<string, unknown>) =>
    apiFetch<void>(`/exam-session/${id}/security-event`, {
      method: 'POST',
      body: { type, clientTs: new Date().toISOString(), details },
    }),
  submit: (id: string) =>
    apiFetch<SessionSummary>(`/exam-session/${id}/submit`, {
      method: 'POST',
      body: { confirm: true },
    }),
  summary: (id: string) => apiFetch<SessionSummary>(`/exam-session/${id}/summary`),
};

// ── results ─────────────────────────────────────────────────────────────────

export interface ResultRow {
  id: string;
  sessionId: string;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  marksObtained: number;
  maxMarks: number;
  percentage: number;
  passed: boolean;
  rank: number | null;
  percentile: number | null;
  timeTakenSec: number | null;
  evaluatorVersion: string;
  adjustmentMarks: number;
  revision: number;
  student: {
    id: string;
    studentCode: string;
    rollNo: string | null;
    batch: { id: number; name: string } | null;
    user: { fullName: string };
  };
  session: { attemptNo: number; status: string };
}

export interface ResultStats {
  attempted: number;
  passed: number;
  average: number;
  highest: number;
  lowest: number;
  median: number;
  distribution: number[];
  subjects: {
    subjectId: number;
    code: string;
    name: string;
    averageMarks: number;
    maxMarks: number;
  }[];
}

export interface ExamResultsPayload {
  exam: {
    id: string;
    name: string;
    status: string;
    resultVisibility: 'IMMEDIATE' | 'AFTER_WINDOW' | 'MANUAL' | 'HIDDEN';
    released: boolean;
    totalMarks: number;
    passMarks: number;
  };
  stats: ResultStats;
  data: ResultRow[];
  meta: { page: number; limit: number; total: number };
}

export interface ReviewQuestion {
  position: number;
  subject: string;
  type: string;
  body: string;
  imagePath: string | null;
  explanation: string | null;
  marks: number;
  negativeMarks: number;
  outcome: 'CORRECT' | 'WRONG' | 'PARTIAL' | 'UNANSWERED';
  score: number;
  keyCorrected?: boolean;
  options: {
    id: string;
    body: string;
    imagePath: string | null;
    correct: boolean;
    selected: boolean;
  }[];
}

export interface SessionResultDetail extends Omit<ResultRow, 'student' | 'session'> {
  breakdown: {
    subject: { code: string; name: string };
    correctCount: number;
    incorrectCount: number;
    unansweredCount: number;
    marksObtained: number;
    maxMarks: number;
  }[];
  history: {
    id: string;
    kind: 'ADJUST' | 'REEVALUATE';
    reason: string;
    marksBefore: number;
    marksAfter: number;
    evaluatorVersion: string;
    changedBy: string;
    createdAt: string;
  }[];
  questions: ReviewQuestion[];
}

export interface KeyOverrideRow {
  id: string;
  questionId: string;
  correctOptionIds: string[];
  reason: string;
  createdBy: string;
}

export interface StudentResultRow {
  sessionId: string;
  examName: string;
  attemptNo: number;
  marksObtained: number;
  maxMarks: number;
  percentage: number;
  passed: boolean;
  reviewAvailable: boolean;
}

export interface StudentResultDetail {
  sessionId: string;
  examId: string;
  leaderboardAvailable: boolean;
  examName: string;
  attemptNo: number;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  marksObtained: number;
  maxMarks: number;
  percentage: number;
  passed: boolean;
  rank: number | null;
  percentile: number | null;
  timeTakenSec: number | null;
  reviewAvailable: boolean;
  breakdown: SessionResultDetail['breakdown'];
}

export const results = {
  forExam: (id: string, params: { page?: number; limit?: number; q?: string; sort?: string }) =>
    apiFetch<ExamResultsPayload>(`/results/exams/${id}${qs({ ...params })}`),
  session: (sessionId: string) => apiFetch<SessionResultDetail>(`/results/sessions/${sessionId}`),
  adjust: (sessionId: string, marks: number, reason: string) =>
    apiFetch<{ before: number; after: number }>(`/results/sessions/${sessionId}/adjust`, {
      method: 'POST',
      body: { marks, reason },
    }),
  release: (examId: string) =>
    apiFetch<{ released: boolean }>(`/exams/${examId}/results/release`, { method: 'POST' }),
  unrelease: (examId: string) =>
    apiFetch<{ released: boolean }>(`/exams/${examId}/results/unrelease`, { method: 'POST' }),
  reevaluate: (examId: string, reason: string) =>
    apiFetch<{ evaluated: number; changed: number; evaluatorVersion: string }>(
      `/exams/${examId}/results/reevaluate`,
      { method: 'POST', body: { reason } },
    ),
  keyOverrides: (examId: string) => apiFetch<KeyOverrideRow[]>(`/exams/${examId}/key-overrides`),
  setKeyOverride: (examId: string, body: unknown) =>
    apiFetch<KeyOverrideRow>(`/exams/${examId}/key-overrides`, { method: 'PUT', body }),
  removeKeyOverride: (examId: string, questionId: string) =>
    apiFetch<void>(`/exams/${examId}/key-overrides/${questionId}`, { method: 'DELETE' }),
  exportUrl: (examId: string) => `/api/v1/results/exams/${examId}/export`,
};

export const studentResults = {
  list: () => apiFetch<StudentResultRow[]>('/student/results'),
  detail: (sessionId: string) => apiFetch<StudentResultDetail>(`/student/results/${sessionId}`),
  review: (sessionId: string) => apiFetch<ReviewQuestion[]>(`/student/results/${sessionId}/review`),
};

// ── system, backups and Safe Exam Browser ───────────────────────────────────

export interface NetCheck {
  level: 'ok' | 'info' | 'warn' | 'error';
  message: string;
}

export interface NetworkReport {
  interfaces: { name: string; address: string; netmask: string; mac: string }[];
  studentUrl: string;
  checks: NetCheck[];
}

export interface SystemHealth {
  ok: boolean;
  uptimeSec: number;
  node: string;
  database: { ok: boolean; latencyMs: number };
  disks: {
    backups: { path: string; freeGb: number; totalGb: number; usedPct: number } | null;
    uploads: { path: string; freeGb: number; totalGb: number; usedPct: number } | null;
  };
  sessionsInProgress: number;
  lastBackup: { at: string; kind: string; ageHours: number } | null;
  warnings: string[];
}

export interface BackupRow {
  id: string;
  kind: 'MANUAL' | 'NIGHTLY' | 'PRE_EXAM' | 'PRE_RESTORE';
  fileName: string;
  sizeBytes: number | null;
  createdAt: string;
  exists: boolean;
}

export const system = {
  health: () => apiFetch<SystemHealth>('/system/health'),
  network: () => apiFetch<NetworkReport>('/system/network'),
  backups: () => apiFetch<BackupRow[]>('/system/backups'),
  createBackup: () => apiFetch<BackupRow>('/system/backups', { method: 'POST' }),
  restore: (id: string, confirm: string) =>
    apiFetch<{ restored: string; safetyBackup: string }>(`/system/backups/${id}/restore`, {
      method: 'POST',
      body: { confirm },
    }),
  downloadBackup: (id: string) => apiDownload(`/system/backups/${id}/download`),
};

export interface SebInfo {
  requireSeb: boolean;
  configKey: string | null;
  browserExamKeys: string[];
  startUrl: string;
  probeUrl: string;
  warnings: string[];
}

export interface SebProbe {
  sebRequired: boolean;
  keysConfigured: boolean;
  verdict: 'OK' | 'MISSING_HEADERS' | 'KEY_MISMATCH' | 'NOT_CONFIGURED';
  via: 'configKey' | 'browserExamKey' | null;
  urlSeen: string;
}

export const seb = {
  info: (examId: string) => apiFetch<SebInfo>(`/exams/${examId}/seb`),
  setKeys: (examId: string, body: { configKey: string | null; browserExamKeys: string[] }) =>
    apiFetch<{ configKey: string | null; browserExamKeys: string[] }>(`/exams/${examId}/seb`, {
      method: 'PUT',
      body,
    }),
  downloadConfig: (examId: string, quitPassword: string) =>
    apiDownload(`/exams/${examId}/seb/config`, { method: 'POST', body: { quitPassword } }),
  probe: (examId: string) => apiFetch<SebProbe>(`/seb/probe?examId=${encodeURIComponent(examId)}`),
};

// ── live monitoring and security review ─────────────────────────────────────

import type { RosterRow, RosterSummary } from '@exam/shared';

export type { RosterRow, RosterSummary };

export interface LiveExamRow extends RosterSummary {
  id: string;
  name: string;
  status: string;
  windowStart: string;
  windowEnd: string;
  durationMinutes: number;
}

export interface RosterPayload {
  rows: RosterRow[];
  summary: RosterSummary;
}

export interface MonitorSessionDetail {
  id: string;
  exam: { id: string; name: string };
  student: { code: string; name: string; batch: string | null };
  status: string;
  connection: string;
  attemptNo: number;
  startedAt: string;
  endsAt: string;
  extraTimeMinutes: number;
  submittedAt: string | null;
  lastHeartbeatAt: string | null;
  machine: { ip: string | null; userAgent: string | null; sebVerified: boolean };
  progress: { position: number; subject: string; state: string; timeSpentMs: number }[];
  events: {
    id: string;
    type: string;
    severity: 'INFO' | 'WARNING' | 'CRITICAL';
    source: 'SERVER' | 'CLIENT';
    serverTs: string;
    reviewOutcome: string | null;
  }[];
}

export interface SecurityEventRow {
  id: string;
  type: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  source: 'SERVER' | 'CLIENT';
  details: unknown;
  serverTs: string;
  sessionId: string | null;
  exam: { id: string; name: string } | null;
  student: { code: string; name: string; batch: string | null } | null;
  review: { outcome: string; note: string; by: string | null; at: string } | null;
}

export const monitoring = {
  live: () => apiFetch<LiveExamRow[]>('/monitoring/live'),
  roster: (examId: string, params: { status?: string; batchId?: number; q?: string } = {}) =>
    apiFetch<RosterPayload>(`/monitoring/exams/${examId}/sessions${qs({ ...params })}`),
  session: (id: string) => apiFetch<MonitorSessionDetail>(`/monitoring/sessions/${id}`),
  forceSubmit: (id: string, reason: string) =>
    apiFetch<unknown>(`/monitoring/sessions/${id}/force-submit`, {
      method: 'POST',
      body: { reason },
    }),
  terminate: (id: string, reason: string) =>
    apiFetch<unknown>(`/monitoring/sessions/${id}/terminate`, { method: 'POST', body: { reason } }),
  extraTime: (id: string, minutes: number, reason: string) =>
    apiFetch<unknown>(`/monitoring/sessions/${id}/extra-time`, {
      method: 'POST',
      body: { minutes, reason },
    }),
  message: (examId: string, text: string) =>
    apiFetch<unknown>(`/monitoring/exams/${examId}/message`, { method: 'POST', body: { text } }),
};

export const securityEvents = {
  list: (params: {
    page?: number;
    limit?: number;
    examId?: string;
    severity?: string;
    reviewed?: string;
    type?: string;
    q?: string;
  }) => apiFetch<Paginated<SecurityEventRow>>(`/security-events${qs({ ...params })}`),
  review: (id: string, outcome: string, note: string) =>
    apiFetch<unknown>(`/security-events/${id}/review`, { method: 'POST', body: { outcome, note } }),
};

// ── analytics and exports ───────────────────────────────────────────────────

export interface ExamAnalytics {
  exam: {
    id: string;
    name: string;
    status: string;
    totalMarks: number;
    passMarks: number;
    durationMinutes: number;
  };
  participation: {
    eligible: number;
    started: number;
    completed: number;
    terminated: number;
    notStarted: number;
    participationPct: number | null;
  };
  scores: {
    mean: number | null;
    median: number | null;
    stddev: number | null;
    min: number | null;
    max: number | null;
    passed: number;
    passPct: number | null;
    avgPercentage: number | null;
    bands: number[];
  };
  time: { avgSec: number | null; medianSec: number | null; durationSec: number; bands: number[] };
  subjects: {
    subjectId: number;
    code: string;
    name: string;
    avgMarks: number;
    maxMarks: number;
    avgPercentage: number | null;
  }[];
  batches: {
    batchId: number;
    name: string;
    n: number;
    mean: number;
    avgPercentage: number;
    passed: number;
  }[];
  difficulty: {
    difficulty: string;
    shown: number;
    correct: number;
    partial: number;
    wrong: number;
    unanswered: number;
    accuracy: number | null;
  }[];
}

export interface QuestionAnalytics {
  questionId: string;
  subject: string | null;
  difficulty: string | null;
  body: string;
  type: string;
  shown: number;
  correct: number;
  partial: number;
  wrong: number;
  unanswered: number;
  accuracy: number | null;
  avgTimeSec: number | null;
  discrimination: number | null;
  keyCorrected: boolean;
  options: {
    optionId: string;
    body: string;
    isKey: boolean;
    chosen: number;
    share: number | null;
  }[];
}

export interface LeaderboardEntry {
  rank: number;
  studentId: string;
  studentCode: string;
  name: string;
  batch: string | null;
  marks: number;
  maxMarks: number;
  percentage: number;
}

export interface Overview {
  exams: Record<string, number>;
  students: number;
  questions: Record<string, number>;
  sittingNow: number;
  trend: {
    examId: string;
    name: string;
    date: string;
    eligible: number;
    completed: number;
    avgPercentage: number | null;
    passPct: number | null;
  }[];
}

export interface StudentProgress {
  history: {
    examId: string;
    name: string;
    date: string;
    marks: number;
    maxMarks: number;
    percentage: number;
    passed: boolean;
  }[];
  subjects: { code: string; name: string; percentage: number | null; exams: number }[];
  average: number | null;
}

export interface StudentLeaderboard {
  top: {
    rank: number;
    name: string;
    batch: string | null;
    marks: number;
    maxMarks: number;
    percentage: number;
    isMe: boolean;
  }[];
  me: { rank: number; marks: number; maxMarks: number; percentage: number } | null;
  counted: number;
}

export const analytics = {
  overview: () => apiFetch<Overview>('/analytics/overview'),
  exam: (examId: string) => apiFetch<ExamAnalytics>(`/analytics/exams/${examId}`),
  questions: (examId: string) =>
    apiFetch<QuestionAnalytics[]>(`/analytics/exams/${examId}/questions`),
  leaderboard: (examId: string, limit = 20) =>
    apiFetch<LeaderboardEntry[]>(`/analytics/exams/${examId}/leaderboard${qs({ limit })}`),
};

export const studentAnalytics = {
  mine: () => apiFetch<StudentProgress>('/student/analytics'),
  leaderboard: (examId: string, limit = 20) =>
    apiFetch<StudentLeaderboard>(`/student/leaderboard/${examId}${qs({ limit })}`),
};

export const exportJobs = {
  create: (body: CreateExportInput) =>
    apiFetch<ExportJobView>('/exports', { method: 'POST', body }),
  get: (id: string) => apiFetch<ExportJobView>(`/exports/${id}`),
  download: (id: string) => apiDownload(`/exports/${id}/download`),
};
