import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, getErrorMessage } from "../api/client";
import type {
  SearchMode,
  SearchPagination,
  SearchRequestPayload,
  SearchResponse,
  SearchResult,
} from "../api/types";
import Alert from "../components/Alert";
import HighlightedSnippet from "../components/HighlightedSnippet";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  FileIcon,
  FolderIcon,
  RefreshIcon,
  SearchIcon,
} from "../components/Icons";
import {
  documentTypeBadgeClassName,
  documentTypeLabel,
  documentTypeShortLabel,
} from "../lib/documents";
import { formatScore, pluralize } from "../lib/format";
import { useWorkspace } from "../workspace/WorkspaceContext";

const PAGE_SIZE = 20;

const MODES: { value: SearchMode; label: string; description: string }[] = [
  {
    value: "keyword",
    label: "Keyword",
    description: "Matches the exact words and phrases in your query using full-text search.",
  },
  {
    value: "semantic",
    label: "Semantic",
    description: "Ranks passages by meaning, even when they use different wording.",
  },
  {
    value: "hybrid",
    label: "Hybrid",
    description: "Blends the keyword and semantic rankings into a single list.",
  },
];

const MODE_VALUES = new Set<string>(MODES.map((item) => item.value));
const TYPE_VALUES = ["pdf", "docx", "text", "image"] as const;

function isSearchMode(value: string | null): value is SearchMode {
  return value !== null && MODE_VALUES.has(value);
}

function parsePage(value: string | null): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : 1;
}

function parseAfter(value: string | null): string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? "" : value;
}

function afterToIso(value: string): string | null {
  if (!value) return null;
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function scoreMetric(mode: SearchMode): string {
  if (mode === "semantic") return "Cosine similarity";
  if (mode === "hybrid") return "Fused rank score";
  return "Text-match score";
}

export default function SearchPage() {
  const { active, collections, collectionsLoading, collectionsError } = useWorkspace();
  const [searchParams, setSearchParams] = useSearchParams();

  const workspaceId = active?.id ?? null;
  const query = (searchParams.get("q") ?? "").trim();
  const mode: SearchMode = isSearchMode(searchParams.get("mode"))
    ? (searchParams.get("mode") as SearchMode)
    : "keyword";
  const collectionId = searchParams.get("collection") ?? "";
  const rawType = searchParams.get("type") ?? "";
  const typeFilter = (TYPE_VALUES as readonly string[]).includes(rawType) ? rawType : "";
  const after = parseAfter(searchParams.get("after"));
  const page = parsePage(searchParams.get("page"));

  const [input, setInput] = useState(query);
  useEffect(() => {
    setInput(query);
  }, [query]);

  const [results, setResults] = useState<SearchResult[]>([]);
  const [pagination, setPagination] = useState<SearchPagination | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  const collectionResolved = collectionId
    ? (collections.find((collection) => collection.id === collectionId) ?? null)
    : null;
  // Only judge the filter once the workspace and its collections have actually loaded.
  const collectionInvalid =
    Boolean(workspaceId) &&
    Boolean(collectionId) &&
    !collectionsLoading &&
    !collectionsError &&
    !collectionResolved;
  const waitingOnCollections = Boolean(collectionId) && collectionsLoading;
  const hasFilters = Boolean(collectionId || typeFilter || after);

  const payload = useMemo<SearchRequestPayload | null>(() => {
    if (!query) return null;
    return {
      query,
      mode,
      filters: {
        collection_ids: collectionId ? [collectionId] : [],
        document_types: typeFilter ? [typeFilter] : [],
        created_after: afterToIso(after),
      },
      page,
      page_size: PAGE_SIZE,
    };
  }, [query, mode, collectionId, typeFilter, after, page]);

  useEffect(() => {
    if (!workspaceId || !payload || collectionInvalid || waitingOnCollections) {
      setResults([]);
      setPagination(null);
      setSearching(false);
      setSearchError(null);
      return;
    }
    const controller = new AbortController();
    setSearching(true);
    setSearchError(null);
    setResults([]);
    setPagination(null);
    api<SearchResponse>("/search", {
      method: "POST",
      workspaceId,
      body: JSON.stringify(payload),
      signal: controller.signal,
    })
      .then((response) => {
        if (controller.signal.aborted) return;
        setResults(response.results);
        setPagination(response.pagination);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setResults([]);
        setPagination(null);
        setSearchError(getErrorMessage(err, "Search failed. Please try again."));
      })
      .finally(() => {
        if (!controller.signal.aborted) setSearching(false);
      });
    return () => controller.abort();
  }, [workspaceId, payload, collectionInvalid, waitingOnCollections, retryTick]);

  const updateParams = (patch: Record<string, string | null>, resetPage = true) => {
    const next = new URLSearchParams(searchParams);
    if (resetPage) next.delete("page");
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === "") next.delete(key);
      else next.set(key, value);
    }
    setSearchParams(next);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = input.trim();
    if (!trimmed) return;
    // The URL change alone re-runs the search when the query or page changes. Bumping the
    // tick in that same event would also fire an urgent effect with the *previous* URL
    // (React Router applies navigations as transitions), sending a stale duplicate search.
    const urlWillChange = trimmed !== query || page !== 1;
    updateParams({ q: trimmed });
    // Re-running the same query (for example after uploading a document) should still refresh.
    if (!urlWillChange) setRetryTick((tick) => tick + 1);
  };

  const clearQuery = () => {
    setInput("");
    const next = new URLSearchParams(searchParams);
    next.delete("q");
    next.delete("page");
    setSearchParams(next);
  };

  const clearFilters = () => {
    updateParams({ collection: null, type: null, after: null });
  };

  const goToPage = (nextPage: number) => {
    updateParams({ page: nextPage <= 1 ? null : String(nextPage) }, false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const activeMode = MODES.find((item) => item.value === mode) ?? MODES[0];
  const total = pagination?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const rangeStart = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(page * PAGE_SIZE, total);
  const blockedByCollection = collectionInvalid || waitingOnCollections;

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-indigo-600">Search</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
          Find anything in your vault
        </h1>
        <p className="mt-1.5 max-w-2xl text-sm text-slate-500">
          Search across every ready document in this workspace. Pick how results are ranked, then
          narrow them down by collection, file type, or date.
        </p>
      </div>

      <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <form onSubmit={submit} role="search" aria-label="Search documents">
          <label htmlFor="search-query" className="sr-only">
            Search query
          </label>
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <div className="relative min-w-0 flex-1">
              <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="search-query"
                type="search"
                value={input}
                onChange={(event) => setInput(event.target.value)}
                maxLength={500}
                placeholder="Search for a phrase, topic, or question..."
                autoComplete="off"
                className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-10 pr-3 text-sm text-slate-900 placeholder:text-slate-400 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
              />
            </div>
            {(input || query) && (
              <button
                type="button"
                onClick={clearQuery}
                className="shrink-0 self-center rounded-lg px-2.5 py-1.5 text-sm font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
              >
                Clear
              </button>
            )}
            <button
              type="submit"
              disabled={!input.trim()}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <SearchIcon className="h-4 w-4" />
              Search
            </button>
          </div>

          <div className="mt-4">
            <div role="group" aria-label="Search mode" className="flex flex-wrap gap-1.5">
              {MODES.map((item) => {
                const selected = mode === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => updateParams({ mode: item.value === "keyword" ? null : item.value })}
                    className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                      selected
                        ? "bg-slate-900 text-white shadow-sm"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-xs text-slate-500">{activeMode.description}</p>
          </div>

          <div className="mt-4 grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-3">
            <div>
              <label
                htmlFor="search-collection"
                className="mb-1 block text-xs font-medium text-slate-600"
              >
                Collection
              </label>
              <select
                id="search-collection"
                value={collectionId}
                onChange={(event) => updateParams({ collection: event.target.value })}
                className="w-full rounded-lg border-0 bg-white px-3 py-2 text-sm text-slate-900 ring-1 ring-inset ring-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="">All collections</option>
                {collectionId && !collectionResolved && !collectionsLoading && (
                  <option value={collectionId}>Unknown collection</option>
                )}
                {collections.map((collection) => (
                  <option key={collection.id} value={collection.id}>
                    {collection.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="search-type" className="mb-1 block text-xs font-medium text-slate-600">
                File type
              </label>
              <select
                id="search-type"
                value={typeFilter}
                onChange={(event) => updateParams({ type: event.target.value })}
                className="w-full rounded-lg border-0 bg-white px-3 py-2 text-sm text-slate-900 ring-1 ring-inset ring-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="">Any type</option>
                <option value="pdf">PDF</option>
                <option value="docx">Word document</option>
                <option value="text">Text &amp; Markdown</option>
                <option value="image">Image</option>
              </select>
            </div>
            <div>
              <label
                htmlFor="search-after"
                className="mb-1 block text-xs font-medium text-slate-600"
              >
                Added after
              </label>
              <input
                id="search-after"
                type="date"
                value={after}
                onChange={(event) => updateParams({ after: event.target.value })}
                className="w-full rounded-lg border-0 bg-white px-3 py-2 text-sm text-slate-900 ring-1 ring-inset ring-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          {hasFilters && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                <span>Filters:</span>
                {collectionResolved && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                    <FolderIcon className="h-3 w-3" />
                    {collectionResolved.name}
                  </span>
                )}
                {typeFilter && (
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                    {documentTypeLabel(typeFilter)}
                  </span>
                )}
                {after && (
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                    After {after}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={clearFilters}
                className="text-xs font-medium text-indigo-600 transition hover:text-indigo-500"
              >
                Clear filters
              </button>
            </div>
          )}
        </form>
      </section>

      <section className="mt-6" aria-busy={searching}>
        {collectionInvalid && (
          <Alert tone="info" className="mb-4">
            The selected collection is not part of the current workspace.{" "}
            <button
              type="button"
              onClick={() => updateParams({ collection: null })}
              className="font-medium underline"
            >
              Remove the collection filter
            </button>
          </Alert>
        )}

        {searchError && (
          <Alert className="mb-4">
            {searchError}{" "}
            <button
              type="button"
              onClick={() => setRetryTick((tick) => tick + 1)}
              className="font-medium underline"
            >
              Try again
            </button>
          </Alert>
        )}

        {!query && !blockedByCollection && (
          <div className="rounded-2xl border border-slate-200 bg-white px-6 py-10 text-center shadow-sm">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
              <SearchIcon className="h-6 w-6" />
            </div>
            <h2 className="mt-4 text-sm font-semibold text-slate-900">Start with a word or a question</h2>
            <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-500">
              Type what you remember about a document and press Enter. Only documents that finished
              processing are searchable.
            </p>
            <div className="mx-auto mt-5 grid max-w-2xl gap-2 text-left sm:grid-cols-3">
              {MODES.map((item) => (
                <div key={item.value} className="rounded-xl bg-slate-50 p-3">
                  <p className="text-xs font-semibold text-slate-800">{item.label}</p>
                  <p className="mt-1 text-xs leading-relaxed text-slate-500">{item.description}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {searching && (
          <div aria-label="Searching" className="space-y-3">
            {[0, 1, 2].map((row) => (
              <div key={row} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex items-center gap-2.5">
                  <div className="h-8 w-10 animate-pulse rounded-lg bg-slate-100" />
                  <div className="h-4 w-1/3 animate-pulse rounded bg-slate-100" />
                </div>
                <div className="mt-4 space-y-2">
                  <div className="h-3 w-full animate-pulse rounded bg-slate-100" />
                  <div className="h-3 w-11/12 animate-pulse rounded bg-slate-100" />
                  <div className="h-3 w-2/3 animate-pulse rounded bg-slate-100" />
                </div>
              </div>
            ))}
          </div>
        )}

        {!searching && !searchError && query && !blockedByCollection && pagination && (
          <>
            {results.length > 0 ? (
              <>
                <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                  <p aria-live="polite" className="text-sm text-slate-500">
                    Showing <span className="font-medium text-slate-700">{rangeStart}</span>–
                    <span className="font-medium text-slate-700">{rangeEnd}</span> of{" "}
                    <span className="font-medium text-slate-700">{total}</span>{" "}
                    {total === 1 ? "result" : "results"} for{" "}
                    <span className="font-medium text-slate-900">“{query}”</span>
                  </p>
                  <p className="text-xs text-slate-400">
                    {activeMode.label} mode · {scoreMetric(mode)}
                  </p>
                </div>

                <ol className="space-y-3">
                  {results.map((result) => (
                    <li
                      key={result.chunk_id}
                      className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-indigo-200 hover:shadow"
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex min-w-0 items-start gap-3">
                          <span
                            className={`mt-0.5 flex h-8 w-10 shrink-0 items-center justify-center rounded-lg text-[10px] font-bold tracking-wide ${documentTypeBadgeClassName(result.source_type)}`}
                          >
                            {documentTypeShortLabel(result.source_type)}
                          </span>
                          <div className="min-w-0">
                            <Link
                              to={`/documents/${result.document_id}`}
                              className="break-words text-sm font-semibold text-slate-900 transition hover:text-indigo-600"
                            >
                              {result.title}
                            </Link>
                            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                              <span>{documentTypeLabel(result.source_type)}</span>
                              {result.page_number !== null && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>Page {result.page_number}</span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                        <span
                          title={scoreMetric(mode)}
                          className="shrink-0 rounded-full bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-500 ring-1 ring-inset ring-slate-200"
                        >
                          {formatScore(result.score)}
                        </span>
                      </div>

                      <p className="mt-3 break-words text-sm leading-relaxed text-slate-600">
                        <HighlightedSnippet text={result.snippet} />
                      </p>

                      <div className="mt-3 flex justify-end">
                        <Link
                          to={`/documents/${result.document_id}`}
                          className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 transition hover:text-indigo-500"
                        >
                          Open document
                          <ChevronRightIcon className="h-3.5 w-3.5" />
                        </Link>
                      </div>
                    </li>
                  ))}
                </ol>

                {totalPages > 1 && (
                  <nav
                    aria-label="Search result pages"
                    className="mt-5 flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm"
                  >
                    <button
                      type="button"
                      onClick={() => goToPage(page - 1)}
                      disabled={page <= 1}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <ChevronLeftIcon className="h-4 w-4" />
                      Previous
                    </button>
                    <p className="text-xs text-slate-500">
                      Page {page} of {totalPages}
                    </p>
                    <button
                      type="button"
                      onClick={() => goToPage(page + 1)}
                      disabled={page >= totalPages}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Next
                      <ChevronRightIcon className="h-4 w-4" />
                    </button>
                  </nav>
                )}
              </>
            ) : total > 0 && page > 1 ? (
              <div className="rounded-2xl border border-slate-200 bg-white px-6 py-10 text-center shadow-sm">
                <h2 className="text-sm font-semibold text-slate-900">This page is empty</h2>
                <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-500">
                  {pluralize(total, "result")} matched, but there is nothing on page {page}.
                </p>
                <button
                  type="button"
                  onClick={() => goToPage(1)}
                  className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800"
                >
                  Go to the first page
                </button>
              </div>
            ) : (
              <div className="rounded-2xl border border-slate-200 bg-white px-6 py-10 text-center shadow-sm">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
                  <FileIcon className="h-6 w-6" />
                </div>
                <h2 className="mt-4 text-sm font-semibold text-slate-900">
                  No results for “{query}”
                </h2>
                <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-500">
                  {mode === "keyword" &&
                    "Keyword search needs the exact words. Try fewer words, Semantic mode, or Hybrid mode."}
                  {mode === "semantic" &&
                    "Semantic search ranks passages by meaning. Try Keyword mode for exact names or numbers, or rephrase the query."}
                  {mode === "hybrid" &&
                    "Try fewer words or a shorter query. Documents without embeddings only appear in Keyword mode."}
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  {hasFilters && (
                    <p className="self-center text-xs text-slate-500">
                      Filters are still active — use Clear filters above to widen the search.
                    </p>
                  )}
                  {mode !== "keyword" && (
                    <button
                      type="button"
                      onClick={() => updateParams({ mode: null })}
                      className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
                    >
                      Try Keyword mode
                    </button>
                  )}
                  {mode === "keyword" && (
                    <button
                      type="button"
                      onClick={() => updateParams({ mode: "hybrid" })}
                      className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
                    >
                      Try Hybrid mode
                    </button>
                  )}
                </div>
              </div>
            )}
          </>
        )}

        {query && !searching && !searchError && !pagination && !blockedByCollection && (
          <div className="flex items-center gap-2 text-sm text-slate-400">
            <RefreshIcon className="h-4 w-4" />
            Preparing results...
          </div>
        )}
      </section>
    </div>
  );
}
