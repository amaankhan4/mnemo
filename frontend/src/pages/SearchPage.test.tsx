import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { SearchResponse, SearchResult } from "../api/types";
import { makeCollection, renderVault } from "../test/harness";
import { apiError, jsonResponse, type MockRequest } from "../test/mockApi";

function makeResult(overrides: Partial<SearchResult> = {}): SearchResult {
  return {
    document_id: "doc-1",
    chunk_id: "chunk-1",
    title: "Password policy",
    snippet: "Reset your password from the account settings page.",
    page_number: 4,
    score: 0.4124,
    source_type: "pdf",
    ...overrides,
  };
}

function searchResponse(
  results: SearchResult[],
  { page = 1, total = results.length }: { page?: number; total?: number } = {},
): SearchResponse {
  return { results, pagination: { page, page_size: 20, total } };
}

function searchRequests(calls: MockRequest[]): MockRequest[] {
  return calls.filter((call) => call.method === "POST" && call.path === "/search");
}

describe("SearchPage", () => {
  it("searches in keyword mode by default and renders highlighted results safely", async () => {
    const user = userEvent.setup();
    const { calls, container } = renderVault({
      route: "/search",
      handler: (request) => {
        if (request.method === "POST" && request.path === "/search") {
          return jsonResponse(
            searchResponse([
              makeResult({
                snippet:
                  'Reset your <mark>password</mark> hygiene <img src=x onerror="alert(1)">',
              }),
            ]),
          );
        }
        throw new Error(`Unexpected ${request.method} ${request.path}`);
      },
    });

    expect(await screen.findByText("Start with a word or a question")).toBeTruthy();

    await user.type(screen.getByRole("searchbox", { name: "Search query" }), "password hygiene");
    await user.click(screen.getByRole("button", { name: "Search" }));

    expect(await screen.findByRole("link", { name: "Password policy" })).toBeTruthy();

    const [request] = searchRequests(calls);
    expect(searchRequests(calls)).toHaveLength(1);
    expect(request.headers.get("X-Workspace-Id")).toBe("ws-personal");
    expect(request.headers.get("Authorization")).toBeNull();
    expect(request.json()).toEqual({
      query: "password hygiene",
      mode: "keyword",
      filters: { collection_ids: [], document_types: [], created_after: null },
      page: 1,
      page_size: 20,
    });

    // Snippets turn <mark> into elements; all other markup stays literal text.
    const marks = container.querySelectorAll("mark");
    expect(marks).toHaveLength(1);
    expect(marks[0].textContent).toBe("password");
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain('<img src=x onerror="alert(1)">');

    expect(screen.getByText(/Page 4/)).toBeTruthy();
    expect(screen.getByText("0.412")).toBeTruthy();
    expect(screen.getByText(/Keyword mode · Text-match score/)).toBeTruthy();

    const links = screen.getAllByRole("link", { name: /Password policy|Open document/ });
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/documents/doc-1",
      "/documents/doc-1",
    ]);
  });

  it("sends mode, filters and page from the URL and resets pagination on changes", async () => {
    const user = userEvent.setup();
    const { calls } = renderVault({
      route:
        "/search?q=policy&mode=semantic&collection=col-1&type=pdf&after=2026-01-01&page=2",
      collections: [makeCollection({ id: "col-1", workspace_id: "ws-personal" })],
      handler: (request) => {
        if (request.method === "POST" && request.path === "/search") {
          return jsonResponse(searchResponse([makeResult()], { page: 2, total: 25 }));
        }
        throw new Error(`Unexpected ${request.method} ${request.path}`);
      },
    });

    expect(await screen.findByRole("link", { name: "Password policy" })).toBeTruthy();

    expect(searchRequests(calls)).toHaveLength(1);
    expect(searchRequests(calls)[0].json()).toEqual({
      query: "policy",
      mode: "semantic",
      filters: {
        collection_ids: ["col-1"],
        document_types: ["pdf"],
        created_after: new Date("2026-01-01T00:00:00").toISOString(),
      },
      page: 2,
      page_size: 20,
    });
    expect((screen.getByRole("searchbox", { name: "Search query" }) as HTMLInputElement).value).toBe(
      "policy",
    );
    expect((screen.getByLabelText("Collection") as HTMLSelectElement).value).toBe("col-1");
    expect((screen.getByLabelText("File type") as HTMLSelectElement).value).toBe("pdf");
    expect((screen.getByLabelText("Added after") as HTMLInputElement).value).toBe("2026-01-01");
    expect(screen.getByRole("button", { name: "Semantic" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(screen.getByText(/Semantic mode · Cosine similarity/)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Hybrid" }));
    await waitFor(() => expect(searchRequests(calls)).toHaveLength(2));
    expect(searchRequests(calls)[1].json()).toEqual({
      query: "policy",
      mode: "hybrid",
      filters: {
        collection_ids: ["col-1"],
        document_types: ["pdf"],
        created_after: new Date("2026-01-01T00:00:00").toISOString(),
      },
      page: 1,
      page_size: 20,
    });

    await user.selectOptions(screen.getByLabelText("File type"), "Any type");
    await waitFor(() => expect(searchRequests(calls)).toHaveLength(3));
    expect(searchRequests(calls)[2].json()).toMatchObject({
      mode: "hybrid",
      filters: {
        collection_ids: ["col-1"],
        document_types: [],
        created_after: new Date("2026-01-01T00:00:00").toISOString(),
      },
      page: 1,
    });

    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(searchRequests(calls)).toHaveLength(4));
    expect(searchRequests(calls)[3].json()).toMatchObject({
      query: "policy",
      mode: "hybrid",
      filters: { collection_ids: [], document_types: [], created_after: null },
      page: 1,
    });
  });

  it("shows the API error and retries the same search", async () => {
    const user = userEvent.setup();
    let attempts = 0;
    renderVault({
      route: "/search?q=reset",
      handler: (request) => {
        if (request.method === "POST" && request.path === "/search") {
          attempts += 1;
          if (attempts === 1) {
            return apiError(503, "SEARCH_UNAVAILABLE", "Search is temporarily unavailable.");
          }
          return jsonResponse(searchResponse([makeResult({ title: "Reset guide" })]));
        }
        throw new Error(`Unexpected ${request.method} ${request.path}`);
      },
    });

    expect(await screen.findByText(/Search is temporarily unavailable\./)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("link", { name: "Reset guide" })).toBeTruthy();
    expect(attempts).toBe(2);
  });

  it("flags a collection filter that does not belong to the current workspace before searching", async () => {
    const user = userEvent.setup();
    const { calls } = renderVault({
      route: "/search?q=policy&collection=col-foreign",
      collections: [makeCollection({ id: "col-1", workspace_id: "ws-personal" })],
      handler: (request) => {
        if (request.method === "POST" && request.path === "/search") {
          return jsonResponse(searchResponse([makeResult()]));
        }
        throw new Error(`Unexpected ${request.method} ${request.path}`);
      },
    });

    expect(
      await screen.findByText(/The selected collection is not part of the current workspace\./),
    ).toBeTruthy();
    expect(searchRequests(calls)).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: "Remove the collection filter" }));

    expect(await screen.findByRole("link", { name: "Password policy" })).toBeTruthy();
    expect(searchRequests(calls)).toHaveLength(1);
    expect(searchRequests(calls)[0].json()).toMatchObject({
      query: "policy",
      filters: { collection_ids: [] },
    });
  });

  it("explains an empty result set and offers mode and filter escapes", async () => {
    const user = userEvent.setup();
    const { calls } = renderVault({
      route: "/search?q=zzz&collection=col-1",
      collections: [makeCollection({ id: "col-1", workspace_id: "ws-personal" })],
      handler: (request) => {
        if (request.method === "POST" && request.path === "/search") {
          return jsonResponse(searchResponse([]));
        }
        throw new Error(`Unexpected ${request.method} ${request.path}`);
      },
    });

    expect(await screen.findByText(/No results for/)).toBeTruthy();
    expect(screen.getByText(/Keyword search needs the exact words/)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(searchRequests(calls)).toHaveLength(2));
    expect(searchRequests(calls)[1].json()).toMatchObject({
      filters: { collection_ids: [], document_types: [], created_after: null },
    });

    expect(await screen.findByText(/No results for/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Try Hybrid mode" }));
    await waitFor(() => expect(searchRequests(calls)).toHaveLength(3));
    expect(searchRequests(calls)[2].json()).toMatchObject({ mode: "hybrid", page: 1 });
    expect(
      await screen.findByText(/Try fewer words or a shorter query\./),
    ).toBeTruthy();
  });

  it("submits a changed query as one request carrying the new text", async () => {
    const user = userEvent.setup();
    const { calls } = renderVault({
      route: "/search?q=old+query",
      handler: (request) => {
        if (request.method === "POST" && request.path === "/search") {
          const body = request.json<{ query: string }>();
          return jsonResponse(
            searchResponse([
              makeResult({ title: body?.query === "new query" ? "New result" : "Old result" }),
            ]),
          );
        }
        throw new Error(`Unexpected ${request.method} ${request.path}`);
      },
    });

    expect(await screen.findByRole("link", { name: "Old result" })).toBeTruthy();

    const box = screen.getByRole("searchbox", { name: "Search query" });
    await user.clear(box);
    await user.type(box, "new query");
    await user.click(screen.getByRole("button", { name: "Search" }));

    expect(await screen.findByRole("link", { name: "New result" })).toBeTruthy();
    expect(searchRequests(calls).map((call) => call.json<{ query: string }>()?.query)).toEqual([
      "old query",
      "new query",
    ]);
  });

  it("re-runs the search when the same query is submitted again", async () => {
    const user = userEvent.setup();
    let attempts = 0;
    const { calls } = renderVault({
      route: "/search?q=policy",
      handler: (request) => {
        if (request.method === "POST" && request.path === "/search") {
          attempts += 1;
          return jsonResponse(
            searchResponse([
              makeResult({
                chunk_id: `chunk-${attempts}`,
                title: attempts === 1 ? "First cache" : "Fresh result",
              }),
            ]),
          );
        }
        throw new Error(`Unexpected ${request.method} ${request.path}`);
      },
    });

    expect(await screen.findByRole("link", { name: "First cache" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Search" }));

    expect(await screen.findByRole("link", { name: "Fresh result" })).toBeTruthy();
    expect(searchRequests(calls)).toHaveLength(2);
    expect(searchRequests(calls)[1].json()).toMatchObject({ query: "policy", page: 1 });
  });

  it("pages through results and handles a page past the end", async () => {
    const user = userEvent.setup();
    const results = Array.from({ length: 20 }, (_, index) =>
      makeResult({
        chunk_id: `chunk-${index + 1}`,
        title: `Note ${index + 1}`,
        page_number: null,
      }),
    );
    const requestPage = (request: MockRequest): number => {
      const body = request.json<{ page: number }>();
      if (!body) throw new Error("Expected a JSON request body");
      return body.page;
    };
    const requestedPages = () => searchRequests(calls).map(requestPage);
    const { calls } = renderVault({
      route: "/search?q=notes",
      handler: (request) => {
        if (request.method === "POST" && request.path === "/search") {
          const requested = requestPage(request);
          if (requested === 1) return jsonResponse(searchResponse(results, { page: 1, total: 45 }));
          if (requested === 2) {
            return jsonResponse(
              searchResponse([makeResult({ chunk_id: "chunk-21", title: "Note 21" })], {
                page: 2,
                total: 45,
              }),
            );
          }
          return jsonResponse(searchResponse([], { page: requested, total: 45 }));
        }
        throw new Error(`Unexpected ${request.method} ${request.path}`);
      },
    });

    expect(await screen.findByText("Page 1 of 3")).toBeTruthy();
    expect(document.body.textContent).toContain("Showing 1–20 of 45 results");

    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByRole("link", { name: "Note 21" })).toBeTruthy();
    expect(screen.getByText("Page 2 of 3")).toBeTruthy();
    expect(document.body.textContent).toContain("Showing 21–40 of 45 results");
    expect(requestedPages()).toEqual([1, 2]);

    // Jump to a page with no results while the total is still non-zero.
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("This page is empty")).toBeTruthy();
    expect(requestedPages()).toEqual([1, 2, 3]);

    await user.click(screen.getByRole("button", { name: "Go to the first page" }));
    expect(await screen.findByText("Page 1 of 3")).toBeTruthy();
    expect(requestedPages()).toEqual([1, 2, 3, 1]);
  });
});
