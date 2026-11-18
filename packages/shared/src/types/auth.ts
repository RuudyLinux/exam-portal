import type { UserRole, UserStatus } from '../constants/roles.js';

export interface AuthenticatedUser {
  id: string;
  username: string;
  email: string | null;
  fullName: string;
  role: UserRole;
  status: UserStatus;
  mustChangePassword: boolean;
  /** Effective codes: role baseline ∪ grants − revokes. Scope is enforced separately. */
  permissions: string[];
}

export interface LoginRequest {
  username: string;
  password: string;
}

export interface LoginResponse {
  user: AuthenticatedUser;
}

export interface Paginated<T> {
  data: T[];
  meta: {
    page: number;
    limit: number;
    total: number;
  };
}
