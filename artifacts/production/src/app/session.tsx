import { createContext, useCallback, useContext, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth, type AuthState } from '@workspace/replit-auth-web';
import { getGetAccessQueryKey, useGetAccess, type AccessContext } from '@workspace/api-client-react';

export const ACCESS_REFRESH_MS = 15_000;

export function errorStatus(err: unknown): number | null {
  if (err && typeof err === 'object' && 'status' in err && typeof (err as { status: unknown }).status === 'number') {
    return (err as { status: number }).status;
  }
  return null;
}

export function isAuthFailure(err: unknown) {
  const s = errorStatus(err);
  return s === 401 || s === 403;
}

export function errorMessage(err: unknown): string {
  if (err && typeof err === 'object' && 'data' in err) {
    const data = (err as { data: unknown }).data;
    if (data && typeof data === 'object') {
      const d = data as Record<string, unknown>;
      if (typeof d.message === 'string') return d.message;
      if (typeof d.error === 'string') return d.error;
    }
  }
  if (err instanceof Error) return err.message;
  return 'Unknown error';
}

/** Never retry forbidden/unauthenticated/conflict requests; retry transient failures briefly. */
export function retryPolicy(count: number, err: unknown) {
  const s = errorStatus(err);
  if (s !== null && s >= 400 && s < 500) return false;
  return count < 2;
}

interface SessionValue {
  auth: AuthState;
  access: AccessContext | undefined;
  accessLoading: boolean;
  accessError: unknown;
  refetchAccess: () => void;
  signOut: () => void;
}

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const queryClient = useQueryClient();
  const accessQuery = useGetAccess({
    query: {
      queryKey: getGetAccessQueryKey(),
      enabled: auth.isAuthenticated,
      refetchInterval: ACCESS_REFRESH_MS,
      refetchOnWindowFocus: 'always',
      retry: retryPolicy,
      staleTime: 0,
    },
  });

  const { logout } = auth;
  const signOut = useCallback(() => {
    queryClient.cancelQueries();
    queryClient.clear();
    logout();
  }, [queryClient, logout]);

  const refetch = accessQuery.refetch;
  const refetchAccess = useCallback(() => {
    void refetch();
  }, [refetch]);

  // Any error hides protected content: data from a previous fetch is not trusted.
  const access = auth.isAuthenticated && !accessQuery.isError ? accessQuery.data : undefined;

  return (
    <SessionContext.Provider
      value={{
        auth,
        access,
        accessLoading: auth.isAuthenticated && accessQuery.isPending,
        accessError: accessQuery.isError ? accessQuery.error : null,
        refetchAccess,
        signOut,
      }}
    >
      {children}
    </SessionContext.Provider>
  );
}

export function useSession() {
  const v = useContext(SessionContext);
  if (!v) throw new Error('useSession must be used inside SessionProvider');
  return v;
}
