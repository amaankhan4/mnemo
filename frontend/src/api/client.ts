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
  ) {
    super(message);
  }
}

// Single-flight: the backend revokes a token family on reuse, so two parallel
// refreshes with the same token would look like theft and log the user out.
let refreshPromise: Promise<boolean> | null = null;

function refreshTokens(): Promise<boolean> {
  refreshPromise ??= (async () => {
    const refresh_token = tokenStore.refresh;
    if (!refresh_token) return false;
    const response = await fetch("/api/v1/auth/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token }),
    });
    if (!response.ok) {
      tokenStore.clear();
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
  const response = await fetch(`/api/v1${path}`, {
    ...rest,
    headers: {
      ...(rest.body ? { "Content-Type": "application/json" } : {}),
      ...(tokenStore.access ? { Authorization: `Bearer ${tokenStore.access}` } : {}),
      ...(workspaceId ? { "X-Workspace-Id": workspaceId } : {}),
      ...headers,
    },
  });

  if (response.status === 401 && retry && tokenStore.refresh && !path.startsWith("/auth/")) {
    if (await refreshTokens()) return api<T>(path, { ...options, retry: false });
  }

  if (response.status === 204) return undefined as T;

  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const error = body?.error;
    throw new ApiError(response.status, error?.code ?? "UNKNOWN", error?.message ?? response.statusText);
  }
  return body as T;
}
