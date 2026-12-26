import type { DocumentStatus } from "../api/types";

interface StatusMeta {
  label: string;
  badgeClassName: string;
  dotClassName: string;
}

const STATUS_META: Record<DocumentStatus, StatusMeta> = {
  pending: {
    label: "Queued",
    badgeClassName: "bg-amber-50 text-amber-700 ring-amber-600/20",
    dotClassName: "bg-amber-500",
  },
  processing: {
    label: "Processing",
    badgeClassName: "bg-sky-50 text-sky-700 ring-sky-600/20",
    dotClassName: "bg-sky-500 animate-pulse",
  },
  indexing: {
    label: "Indexing",
    badgeClassName: "bg-indigo-50 text-indigo-700 ring-indigo-600/20",
    dotClassName: "bg-indigo-500 animate-pulse",
  },
  retry_pending: {
    label: "Retrying",
    badgeClassName: "bg-orange-50 text-orange-700 ring-orange-600/20",
    dotClassName: "bg-orange-500",
  },
  ready: {
    label: "Ready",
    badgeClassName: "bg-emerald-50 text-emerald-700 ring-emerald-600/20",
    dotClassName: "bg-emerald-500",
  },
  failed: {
    label: "Failed",
    badgeClassName: "bg-rose-50 text-rose-700 ring-rose-600/20",
    dotClassName: "bg-rose-500",
  },
};

const FALLBACK_STATUS: StatusMeta = {
  label: "Unknown",
  badgeClassName: "bg-slate-100 text-slate-600 ring-slate-500/20",
  dotClassName: "bg-slate-400",
};

export function statusMeta(status: string): StatusMeta {
  return STATUS_META[status as DocumentStatus] ?? { ...FALLBACK_STATUS, label: status || "Unknown" };
}

export function isTerminalStatus(status: string): boolean {
  return status === "ready" || status === "failed";
}

export function documentStatusDescription(status: string): string {
  switch (status) {
    case "pending":
      return "Queued for processing. The dispatcher picks up new jobs within about a minute.";
    case "processing":
      return "Extracting text, splitting it into chunks, and generating embeddings.";
    case "indexing":
      return "Writing search chunks and embeddings into the index.";
    case "retry_pending":
      return "The last attempt failed. The job is queued for another attempt.";
    case "ready":
      return "Indexed and searchable with keyword, semantic, and hybrid search.";
    case "failed":
      return "Processing failed. The details below explain what went wrong.";
    default:
      return "Waiting for a status update.";
  }
}

export function documentTypeLabel(sourceType: string): string {
  switch (sourceType) {
    case "pdf":
      return "PDF";
    case "docx":
      return "Word document";
    case "text":
      return "Text";
    case "image":
      return "Image";
    default:
      return sourceType ? sourceType.toUpperCase() : "File";
  }
}

export function documentTypeShortLabel(sourceType: string): string {
  switch (sourceType) {
    case "pdf":
      return "PDF";
    case "docx":
      return "DOC";
    case "text":
      return "TXT";
    case "image":
      return "IMG";
    default:
      return (sourceType || "FILE").slice(0, 3).toUpperCase();
  }
}

export function documentTypeBadgeClassName(sourceType: string): string {
  switch (sourceType) {
    case "pdf":
      return "bg-rose-100 text-rose-700";
    case "docx":
      return "bg-blue-100 text-blue-700";
    case "text":
      return "bg-emerald-100 text-emerald-700";
    case "image":
      return "bg-purple-100 text-purple-700";
    default:
      return "bg-slate-100 text-slate-600";
  }
}
