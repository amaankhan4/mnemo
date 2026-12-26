const ACCESS_KEY = "mnemo.access_token";
const REFRESH_KEY = "mnemo.refresh_token";

export const tokenStore = {
  get access() {
    return localStorage.getItem(ACCESS_KEY);
  },
  get refresh() {
    return localStorage.getItem(REFRESH_KEY);
  },
  save(tokens: { access_token: string; refresh_token?: string }) {
    localStorage.setItem(ACCESS_KEY, tokens.access_token);
    if (tokens.refresh_token) localStorage.setItem(REFRESH_KEY, tokens.refresh_token);
  },
  clear() {
    localStorage.removeItem(ACCESS_KEY);
    localStorage.removeItem(REFRESH_KEY);
  },
};

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function getErrorMessage(error: unknown, fallback = "Something went wrong."): string {
  if (error instanceof ApiError) {
    // A 413 without the API's JSON envelope comes from the proxy body cap (Caddy).
    if (error.status === 413 && error.code === "UNKNOWN") {
      return "That upload is too large for the server to accept.";
    }
    return error.message;
  }
  return fallback;
}

type AuthExpiredListener = () => void;
const authExpiredListeners = new Set<AuthExpiredListener>();

/** Lets the auth layer react when a session can no longer be refreshed. */
export function onAuthExpired(listener: AuthExpiredListener): () => void {
  authExpiredListeners.add(listener);
  return () => {
    authExpiredListeners.delete(listener);
  };
}

function notifyAuthExpired() {
  for (const listener of authExpiredListeners) listener();
}

// Single-flight: the backend revokes a token family on reuse, so two parallel
// refreshes with the same token would look like theft and log the user out.
let refreshPromise: Promise<boolean> | null = null;

function refreshTokens(): Promise<boolean> {
  refreshPromise ??= (async () => {
    const refresh_token = tokenStore.refresh;
    if (!refresh_token) {
      tokenStore.clear();
      notifyAuthExpired();
      return false;
    }
    const response = await fetch("/api/v1/auth/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token }),
    });
    if (!response.ok) {
      tokenStore.clear();
      notifyAuthExpired();
      return false;
    }
    tokenStore.save(await response.json());
    return true;
  })().finally(() => {
    refreshPromise = null;
  });
  return refreshPromise;
}

interface ApiOptions extends RequestInit {
  workspaceId?: string;
  retry?: boolean;
}

export async function api<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const { workspaceId, retry = true, headers, ...rest } = options;
  // Never set Content-Type for FormData: the browser must add the multipart boundary.
  const isFormData = typeof FormData !== "undefined" && rest.body instanceof FormData;
  const response = await fetch(`/api/v1${path}`, {
    ...rest,
    headers: {
      ...(rest.body && !isFormData ? { "Content-Type": "application/json" } : {}),
      ...(tokenStore.access ? { Authorization: `Bearer ${tokenStore.access}` } : {}),
      ...(workspaceId ? { "X-Workspace-Id": workspaceId } : {}),
      ...headers,
    },
  });

  // A 401 on a non-auth route means the session is gone (no refresh token, or the
  // refresh failed). Auth routes are excluded so a wrong password stays a form error.
  if (response.status === 401 && retry && !path.startsWith("/auth/")) {
    if (tokenStore.refresh) {
      if (await refreshTokens()) return api<T>(path, { ...options, retry: false });
    } else {
      tokenStore.clear();
      notifyAuthExpired();
    }
  }

  if (response.status === 204) return undefined as T;

  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const error = body?.error;
    throw new ApiError(
      response.status,
      error?.code ?? "UNKNOWN",
      error?.message ?? (response.statusText || `Request failed (${response.status})`),
      error?.details ?? {},
    );
  }
  return body as T;
}
