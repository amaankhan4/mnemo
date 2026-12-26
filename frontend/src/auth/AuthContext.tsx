import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, onAuthExpired, tokenStore } from "../api/client";
import type { AuthTokens, User } from "../api/types";

interface AuthState {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string, displayName: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!tokenStore.access) {
      setLoading(false);
      return;
    }
    api<User>("/auth/me")
      .then(setUser)
      .catch(() => tokenStore.clear())
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => onAuthExpired(() => setUser(null)), []);

  const value = useMemo<AuthState>(
    () => ({
      user,
      loading,
      login: async (email, password) => {
        const data = await api<AuthTokens>("/auth/login", {
          method: "POST",
          body: JSON.stringify({ email, password }),
        });
        tokenStore.save(data);
        setUser(data.user);
      },
      register: async (email, password, displayName) => {
        const data = await api<AuthTokens>("/auth/register", {
          method: "POST",
          body: JSON.stringify({ email, password, display_name: displayName }),
        });
        tokenStore.save(data);
        setUser(data.user);
      },
      logout: async () => {
        const refresh_token = tokenStore.refresh;
        tokenStore.clear();
        setUser(null);
        if (refresh_token) {
          await api("/auth/logout", {
            method: "POST",
            body: JSON.stringify({ refresh_token }),
          }).catch(() => undefined);
        }
      },
    }),
    [user, loading],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
}
