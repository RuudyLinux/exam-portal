import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AuthenticatedUser, UserRole } from '@exam/shared';
import { ApiError, setCsrfToken } from '../../lib/api';
import { auth } from '../../lib/endpoints';

const ME_KEY = ['auth', 'me'] as const;

/** Reads the CSRF cookie the server set alongside the session cookie. */
function readCsrfCookie(): string | null {
  const match = document.cookie.match(/(?:^|;\s*)exam_csrf=([^;]+)/);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

export function useSession() {
  const query = useQuery({
    queryKey: ME_KEY,
    queryFn: async () => {
      const csrf = readCsrfCookie();
      if (csrf) setCsrfToken(csrf);

      try {
        const { user } = await auth.me();
        return user;
      } catch (err) {
        // 401 is the normal "not signed in" answer, not an error state.
        if (err instanceof ApiError && err.status === 401) return null;
        throw err;
      }
    },
    staleTime: 60_000,
    retry: false,
  });

  return {
    user: query.data ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
  };
}

export function useLogin(role: UserRole) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: { username: string; password: string }) => {
      const { user } = await auth.login(role, input);
      // The login response sets both cookies; pick up the CSRF token before
      // any mutating request is attempted.
      const csrf = readCsrfCookie();
      if (csrf) setCsrfToken(csrf);
      return user;
    },
    onSuccess: (user: AuthenticatedUser) => {
      queryClient.setQueryData(ME_KEY, user);
    },
  });
}

export function useLogout() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => auth.logout(),
    onSettled: () => {
      // Clear locally even if the request failed — the user asked to leave,
      // and a stale cached identity on a shared lab machine is worse than an
      // orphaned server session, which expires on its own.
      setCsrfToken(null);
      queryClient.setQueryData(ME_KEY, null);
      void queryClient.invalidateQueries();
    },
  });
}

export function useChangePassword() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: auth.changePassword,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ME_KEY }),
  });
}

export function hasPermission(user: AuthenticatedUser | null, code: string): boolean {
  // Mirrors the server, but is never the enforcement point — it only decides
  // whether to render a control (docs/03 "Hard invariants").
  return user?.permissions.includes(code) ?? false;
}
