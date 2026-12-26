import { vi } from "vitest";

export interface MockRequest {
  method: string;
  /** Path below /api/v1, including the query string. */
  path: string;
  headers: Headers;
  body: BodyInit | null | undefined;
  /** Parsed JSON body, or null when the body is not a string. */
  json: <T = unknown>() => T | null;
}

export type MockHandler = (request: MockRequest) => Response | Promise<Response>;

export function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function noContent(): Response {
  return new Response(null, { status: 204 });
}

/** Mirrors the backend's error envelope. */
export function apiError(
  status: number,
  code: string,
  message: string,
  details: Record<string, unknown> = {},
): Response {
  return jsonResponse({ error: { code, message, details } }, status);
}

/**
 * Stub global fetch with a handler that receives a normalized view of the
 * request. Every call is recorded so tests can assert on paths, headers and bodies.
 */
export function mockFetch(handler: MockHandler) {
  const calls: MockRequest[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const parsed = new URL(rawUrl, "http://localhost");
    const path = parsed.pathname.replace(/^\/api\/v1/, "") + parsed.search;
    const request: MockRequest = {
      method: (init?.method ?? "GET").toUpperCase(),
      path,
      headers: new Headers(init?.headers),
      body: init?.body,
      json: <T = unknown>() => (typeof init?.body === "string" ? (JSON.parse(init.body) as T) : null),
    };
    calls.push(request);
    return handler(request);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls, fetchMock };
}
