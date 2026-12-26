import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, ApiError, getErrorMessage } from "../api/client";
import type { DocumentItem, DocumentStatusResponse } from "../api/types";
import Alert from "../components/Alert";
import {
  ArrowLeftIcon,
  FileIcon,
  FolderIcon,
  RefreshIcon,
  SearchIcon,
  TrashIcon,
} from "../components/Icons";
import StatusBadge from "../components/StatusBadge";
import {
  documentStatusDescription,
  documentTypeBadgeClassName,
  documentTypeLabel,
  documentTypeShortLabel,
  isTerminalStatus,
} from "../lib/documents";
import { formatDateTime, formatFileSize } from "../lib/format";
import { useWorkspace } from "../workspace/WorkspaceContext";

const POLL_INTERVAL_MS = 3000;

const JOB_STATUS_LABELS: Record<string, string> = {
  pending: "Waiting to be dispatched",
  processing: "Running",
  completed: "Completed",
  failed: "Failed",
  retry_pending: "Waiting for a retry",
};

function jobStatusLabel(jobStatus: string | null): string {
  if (!jobStatus) return "Not scheduled";
  return JOB_STATUS_LABELS[jobStatus] ?? jobStatus;
}

function isNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

export default function DocumentDetailPage() {
  const { documentId } = useParams<{ documentId: string }>();
  const navigate = useNavigate();
  const { active, collections } = useWorkspace();

  const workspaceId = active?.id ?? null;
  const canEdit = Boolean(active && active.role !== "viewer");

  const [document, setDocument] = useState<DocumentItem | null>(null);
  const [jobInfo, setJobInfo] = useState<DocumentStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const requestSeq = useRef(0);
  const activeKeyRef = useRef("");
  const screenKey = workspaceId && documentId ? `${workspaceId}|${documentId}` : "";

  const load = useCallback(
    async (silent = false) => {
      if (!workspaceId || !documentId) return;
      const key = `${workspaceId}|${documentId}`;
      if (key !== activeKeyRef.current) return;
      const seq = ++requestSeq.current;
      if (!silent) {
        setLoading(true);
        setLoadError(null);
        setNotFound(false);
      }
      try {
        const [detail, status] = await Promise.all([
          api<DocumentItem>(`/documents/${documentId}`, { workspaceId }),
          api<DocumentStatusResponse>(`/documents/${documentId}/status`, { workspaceId }),
        ]);
        if (seq !== requestSeq.current || key !== activeKeyRef.current) return;
        setDocument(detail);
        setJobInfo(status);
        setLoadError(null);
        setNotFound(false);
        setRefreshError(null);
      } catch (err) {
        if (seq !== requestSeq.current || key !== activeKeyRef.current) return;
        if (!silent) {
          setDocument(null);
          setJobInfo(null);
          if (isNotFound(err)) {
            setNotFound(true);
            setLoadError(null);
          } else {
            setLoadError(getErrorMessage(err, "Could not load this document."));
          }
        } else if (!isNotFound(err)) {
          // Keep showing the last known state; polling will try again.
          setRefreshError(getErrorMessage(err, "Could not refresh the processing status."));
        }
      } finally {
        if (seq === requestSeq.current && key === activeKeyRef.current && !silent) {
          setLoading(false);
        }
      }
    },
    [workspaceId, documentId],
  );

  useEffect(() => {
    activeKeyRef.current = screenKey;
    requestSeq.current += 1;
    setDocument(null);
    setJobInfo(null);
    setLoadError(null);
    setNotFound(false);
    setRefreshError(null);
    setActionError(null);
    setDeleting(false);
    setLoading(true);
    void load();
  }, [screenKey, load]);

  const liveStatus = jobInfo?.status ?? document?.status ?? null;
  const pending = liveStatus !== null && !isTerminalStatus(liveStatus);

  useEffect(() => {
    if (!pending) return;
    const timer = window.setInterval(() => {
      void load(true);
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [pending, load]);

  const removeDocument = async () => {
    if (!document || !workspaceId || deleting || !canEdit) return;
    if (!window.confirm(`Delete "${document.title}"? This removes the document and its search index.`)) {
      return;
    }
    const requestKey = activeKeyRef.current;
    setDeleting(true);
    setActionError(null);
    try {
      await api(`/documents/${document.id}`, { method: "DELETE", workspaceId });
      if (activeKeyRef.current !== requestKey) return;
      navigate(document.collection_id ? `/collections/${document.collection_id}` : "/");
    } catch (err) {
      if (activeKeyRef.current !== requestKey) return;
      setActionError(getErrorMessage(err, "Could not delete the document."));
      setDeleting(false);
    }
  };

  if (loading) {
    return (
      <div
        className="mx-auto max-w-4xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8"
        aria-label="Loading document"
      >
        <div className="h-4 w-24 animate-pulse rounded bg-slate-200" />
        <div className="mt-5 h-8 w-2/3 animate-pulse rounded bg-slate-200" />
        <div className="mt-3 h-4 w-48 animate-pulse rounded bg-slate-200" />
        <div className="mt-7 h-40 animate-pulse rounded-2xl bg-white shadow-sm ring-1 ring-slate-200" />
        <div className="mt-5 h-48 animate-pulse rounded-2xl bg-white shadow-sm ring-1 ring-slate-200" />
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="mx-auto flex max-w-4xl flex-col items-center px-4 py-20 text-center sm:px-6 lg:px-8">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
          <FileIcon className="h-6 w-6" />
        </div>
        <h1 className="mt-4 text-lg font-semibold text-slate-900">Document not found</h1>
        <p className="mt-1 max-w-sm text-sm text-slate-500">
          This document does not exist in the current workspace, or it has been deleted.
        </p>
        <Link
          to="/"
          className="mt-5 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800"
        >
          <ArrowLeftIcon className="h-4 w-4" />
          Back to vault
        </Link>
      </div>
    );
  }

  if (loadError || !document) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 transition hover:text-slate-800"
        >
          <ArrowLeftIcon className="h-4 w-4" />
          All documents
        </Link>
        <Alert className="mt-5">
          {loadError ?? "Could not load this document."}{" "}
          <button type="button" onClick={() => void load()} className="font-medium underline">
            Try again
          </button>
        </Alert>
      </div>
    );
  }

  const collection = document.collection_id
    ? (collections.find((item) => item.id === document.collection_id) ?? null)
    : null;
  const status = liveStatus ?? document.status;

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
      <Link
        to={document.collection_id ? `/collections/${document.collection_id}` : "/"}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 transition hover:text-slate-800"
      >
        <ArrowLeftIcon className="h-4 w-4" />
        {document.collection_id ? "Back to collection" : "All documents"}
      </Link>

      <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3.5">
          <span
            className={`mt-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[11px] font-bold tracking-wide ${documentTypeBadgeClassName(document.source_type)}`}
          >
            {documentTypeShortLabel(document.source_type)}
          </span>
          <div className="min-w-0">
            <h1 className="break-words text-2xl font-semibold tracking-tight text-slate-900">
              {document.title}
            </h1>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <StatusBadge status={status} />
              <span className="text-xs text-slate-500">
                {documentTypeLabel(document.source_type)} · {formatFileSize(document.file_size)} ·
                Added {formatDateTime(document.created_at)}
              </span>
            </div>
          </div>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => void removeDocument()}
            disabled={deleting}
            className="inline-flex shrink-0 items-center justify-center gap-2 self-start rounded-lg border border-rose-200 bg-white px-3 py-2 text-sm font-medium text-rose-600 shadow-sm transition hover:bg-rose-50 disabled:opacity-50"
          >
            <TrashIcon className="h-4 w-4" />
            {deleting ? "Deleting..." : "Delete"}
          </button>
        )}
      </div>

      {actionError && <Alert className="mt-5">{actionError}</Alert>}

      <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Processing status</h2>
            <p className="mt-1 text-sm text-slate-500">{documentStatusDescription(status)}</p>
          </div>
          {pending && (
            <span
              className="mt-0.5 h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-slate-200 border-t-indigo-600"
              aria-label="Checking for updates"
            />
          )}
        </div>

        {status === "failed" && jobInfo?.error_message && (
          <Alert className="mt-4">
            <span className="font-medium">What went wrong: </span>
            {jobInfo.error_message}
          </Alert>
        )}
        {status === "retry_pending" && jobInfo?.error_message && (
          <Alert tone="info" className="mt-4">
            <span className="font-medium">Last attempt: </span>
            {jobInfo.error_message}
          </Alert>
        )}
        {status === "failed" && !jobInfo?.error_message && (
          <Alert className="mt-4">
            Processing failed without an error message. Try deleting the document and uploading it
            again.
          </Alert>
        )}

        {refreshError && (
          <Alert className="mt-4">
            {refreshError}{" "}
            <button type="button" onClick={() => void load(true)} className="font-medium underline">
              Refresh now
            </button>
          </Alert>
        )}

        <dl className="mt-5 grid gap-x-6 gap-y-4 border-t border-slate-100 pt-5 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">Pipeline</dt>
            <dd className="mt-1 text-slate-700">
              {pending ? "In progress" : status === "ready" ? "Complete" : "Stopped"}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">
              Job status
            </dt>
            <dd className="mt-1 text-slate-700">{jobStatusLabel(jobInfo?.job_status ?? null)}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">Attempts</dt>
            <dd className="mt-1 text-slate-700">{jobInfo?.attempts ?? 0}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">
              Job ID
            </dt>
            <dd className="mt-1 break-all font-mono text-xs leading-5 text-slate-600">
              {jobInfo?.job_id ?? "—"}
            </dd>
          </div>
        </dl>

        {status === "ready" && (
          <div className="mt-5 flex flex-wrap gap-2 border-t border-slate-100 pt-5">
            <Link
              to={
                collection
                  ? `/search?collection=${encodeURIComponent(collection.id)}`
                  : "/search"
              }
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-indigo-500"
            >
              <SearchIcon className="h-4 w-4" />
              {collection ? `Search ${collection.name}` : "Search your vault"}
            </Link>
            <button
              type="button"
              onClick={() => void load(true)}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
            >
              <RefreshIcon className="h-4 w-4" />
              Refresh
            </button>
          </div>
        )}
      </section>

      <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="text-sm font-semibold text-slate-900">Details</h2>
        <dl className="mt-4 grid gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">Type</dt>
            <dd className="mt-1 text-slate-700">
              {documentTypeLabel(document.source_type)}{" "}
              <span className="text-xs text-slate-400">({document.mime_type})</span>
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">Size</dt>
            <dd className="mt-1 text-slate-700">{formatFileSize(document.file_size)}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">
              Collection
            </dt>
            <dd className="mt-1 text-slate-700">
              {collection ? (
                <Link
                  to={`/collections/${collection.id}`}
                  className="inline-flex items-center gap-1.5 text-indigo-600 transition hover:text-indigo-500"
                >
                  <FolderIcon className="h-4 w-4" />
                  {collection.name}
                </Link>
              ) : document.collection_id ? (
                <span className="text-slate-400">Unavailable</span>
              ) : (
                <span className="text-slate-400">No collection</span>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">
              Uploaded
            </dt>
            <dd className="mt-1 text-slate-700">{formatDateTime(document.created_at)}</dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">
              Document ID
            </dt>
            <dd className="mt-1 break-all font-mono text-xs leading-5 text-slate-600">
              {document.id}
            </dd>
          </div>
        </dl>
      </section>
    </div>
  );
}
