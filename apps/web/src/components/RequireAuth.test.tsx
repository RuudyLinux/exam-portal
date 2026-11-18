import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { AuthenticatedUser } from '@exam/shared';

import { RequireAuth } from './RequireAuth';

const sessionState: { user: AuthenticatedUser | null; isLoading: boolean } = {
  user: null,
  isLoading: false,
};

vi.mock('../features/auth/useAuth', () => ({
  useSession: () => sessionState,
}));

const user = (over: Partial<AuthenticatedUser> = {}): AuthenticatedUser => ({
  id: '1',
  username: 'u',
  email: null,
  fullName: 'U',
  role: 'ADMIN',
  status: 'ACTIVE',
  mustChangePassword: false,
  permissions: [],
  ...over,
});

function renderAt(path: string, role: AuthenticatedUser['role']) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/admin"
          element={
            <RequireAuth role={role}>
              <p>admin area</p>
            </RequireAuth>
          }
        />
        <Route path="/admin/login" element={<p>admin login</p>} />
        <Route path="/staff/login" element={<p>staff login</p>} />
        <Route path="/student/login" element={<p>student login</p>} />
        <Route path="/change-password" element={<p>change password</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  sessionState.user = null;
  sessionState.isLoading = false;
});

describe('RequireAuth', () => {
  it('renders the protected area for a matching role', () => {
    sessionState.user = user();
    renderAt('/admin', 'ADMIN');
    expect(screen.getByText('admin area')).toBeInTheDocument();
  });

  it('redirects an anonymous visitor to the matching portal login', () => {
    renderAt('/admin', 'ADMIN');
    expect(screen.getByText('admin login')).toBeInTheDocument();
  });

  it('sends a signed-in student away from the admin area to their own portal', () => {
    // Not to the admin login — they are already authenticated, just not here.
    sessionState.user = user({ role: 'STUDENT' });
    renderAt('/admin', 'ADMIN');
    expect(screen.getByText('student login')).toBeInTheDocument();
  });

  it('forces an outstanding password change before anything else', () => {
    sessionState.user = user({ mustChangePassword: true });
    renderAt('/admin', 'ADMIN');
    expect(screen.getByText('change password')).toBeInTheDocument();
  });

  it('shows a loading state rather than bouncing to login while resolving', () => {
    // Redirecting during the /auth/me round trip would log out every user on
    // a page refresh.
    sessionState.isLoading = true;
    renderAt('/admin', 'ADMIN');
    expect(screen.queryByText('admin login')).not.toBeInTheDocument();
    expect(screen.queryByText('admin area')).not.toBeInTheDocument();
  });
});
