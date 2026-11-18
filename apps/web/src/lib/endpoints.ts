import type {
  AuthenticatedUser,
  ImportPreview,
  LoginInput,
  Paginated,
  PermissionDef,
  UserRole,
} from '@exam/shared';
import { apiFetch } from './api';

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
