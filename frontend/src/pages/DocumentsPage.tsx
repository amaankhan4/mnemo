import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
} from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, ApiError, getErrorMessage } from "../api/client";
import type { DocumentItem, UploadResponse } from "../api/types";
import Alert from "../components/Alert";
import {
  ArrowLeftIcon,
  FileIcon,
  FolderIcon,
  RefreshIcon,
  SearchIcon,
  TrashIcon,
  UploadIcon,
} from "../components/Icons";
import StatusBadge from "../components/StatusBadge";
import {
  documentTypeBadgeClassName,
  documentTypeLabel,
  documentTypeShortLabel,
  isTerminalStatus,
} from "../lib/documents";
import { formatDate, formatDateTime, formatFileSize, pluralize } from "../lib/format";
import { useWorkspace } from "../workspace/WorkspaceContext";

interface UploadErrorState {
  message: string;
  existingDocumentId?: string;
}

interface UploadSuccessState {
  documentId: string;
  title: string;
}

export default function DocumentsPage() {
  const { collectionId } = useParams<{ collectionId?: string }>();
  const navigate = useNavigate();
  const {
    active,
    collections,
    collectionsLoading,
    collectionsError,
    reloadCollections,
    deleteCollection,
  } = useWorkspace();

  const workspaceId = active?.id ?? null;
  const canEdit = Boolean(active && active.role !== "viewer");
  const activeCollection = collectionId
    ? (collections.find((collection) => collection.id === collectionId) ?? null)
    : null;
  const collectionResolving = Boolean(collectionId) && collectionsLoading && !activeCollection;
  const collectionMissing =
    Boolean(collectionId) && !collectionsLoading && !collectionsError && !activeCollection;

  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deletingCollection, setDeletingCollection] = useState(false);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadCollectionId, setUploadCollectionId] = useState(collectionId ?? "");
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<UploadErrorState | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<UploadSuccessState | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const requestSeq = useRef(0);
  // Key of the workspace + collection currently on screen. Captured by every async
  // action so a response that arrives after the user switches context is discarded.
  const activeKeyRef = useRef("");
  const screenKey = workspaceId ? `${workspaceId}|${collectionId ?? ""}` : "";

  const loadDocuments = useCallback(
    async (silent = false) => {
      if (!workspaceId) return;
      const key = `${workspaceId}|${collectionId ?? ""}`;
      if (key !== activeKeyRef.current) return;
      const seq = ++requestSeq.current;
      if (!silent) {
        setLoading(true);
        setLoadError(null);
      }
      try {
        const query = collectionId ? `?collection_id=${encodeURIComponent(collectionId)}` : "";
        const data = await api<DocumentItem[]>(`/documents${query}`, { workspaceId });
        if (seq !== requestSeq.current || key !== activeKeyRef.current) return;
        setDocuments(data);
        setLoadError(null);
      } catch (err) {
        if (seq !== requestSeq.current || key !== activeKeyRef.current) return;
        setLoadError(getErrorMessage(err, "Could not load documents."));
      } finally {
        if (seq === requestSeq.current && key === activeKeyRef.current && !silent) {
          setLoading(false);
        }
      }
    },
    [workspaceId, collectionId],
  );

  // Reset and reload whenever the workspace or collection filter changes.
  useEffect(() => {
    activeKeyRef.current = screenKey;
    requestSeq.current += 1;
    setDocuments([]);
    setLoadError(null);
    setActionError(null);
    setSelectedFile(null);
    setUploadError(null);
    setUploadSuccess(null);
    setDeletingId(null);
    setLoading(true);
    if (fileInputRef.current) fileInputRef.current.value = "";
    void loadDocuments();
    // screenKey is derived from workspaceId + collectionId, which loadDocuments depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadDocuments]);

  useEffect(() => {
    setUploadCollectionId(collectionId ?? "");
  }, [collectionId, workspaceId]);

  const hasPendingDocuments = documents.some((document) => !isTerminalStatus(document.status));

  // Poll the list while any document is still queued or processing.
  useEffect(() => {
    if (!workspaceId || !hasPendingDocuments) return;
    const timer = window.setInterval(() => {
      void loadDocuments(true);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [workspaceId, hasPendingDocuments, loadDocuments]);

  const acceptFile = (file: File | null | undefined) => {
    if (!file || uploading || !canEdit) return;
    setSelectedFile(file);
    setUploadError(null);
    setUploadSuccess(null);
  };

  const clearSelectedFile = () => {
    setSelectedFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleUpload = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedFile || !workspaceId || uploading || !canEdit) return;
    const file = selectedFile;
    const targetCollectionId = uploadCollectionId;
    const requestKey = activeKeyRef.current;
    setUploading(true);
    setUploadError(null);
    setUploadSuccess(null);
    try {
      const form = new FormData();
      form.append("file", file);
      if (targetCollectionId) form.append("collection_id", targetCollectionId);
      const response = await api<UploadResponse>("/documents/upload", {
        method: "POST",
        workspaceId,
        body: form,
      });
      if (activeKeyRef.current !== requestKey) return;
      setUploadSuccess({ documentId: response.document_id, title: file.name });
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      await loadDocuments(true);
    } catch (err) {
      if (activeKeyRef.current !== requestKey) return;
      const existingDocumentId =
        err instanceof ApiError && typeof err.details.existing_document_id === "string"
          ? err.details.existing_document_id
          : undefined;
      setUploadError({
        message: getErrorMessage(err, "Upload failed. Check your connection and try again."),
        existingDocumentId,
      });
    } finally {
      setUploading(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    const file = event.dataTransfer.files.length > 0 ? event.dataTransfer.files[0] : null;
    acceptFile(file);
  };

  const removeDocument = async (document: DocumentItem) => {
    if (!workspaceId || deletingId) return;
    if (!window.confirm(`Delete "${document.title}"? This removes the document and its search index.`)) {
      return;
    }
    setDeletingId(document.id);
    setActionError(null);
    const requestKey = activeKeyRef.current;
    try {
      await api(`/documents/${document.id}`, { method: "DELETE", workspaceId });
      if (activeKeyRef.current !== requestKey) return;
      // Invalidate any poll started before the delete so it cannot re-add the row.
      requestSeq.current += 1;
      setDocuments((prev) => prev.filter((item) => item.id !== document.id));
      setUploadSuccess((prev) => (prev?.documentId === document.id ? null : prev));
    } catch (err) {
      if (activeKeyRef.current !== requestKey) return;
      setActionError(getErrorMessage(err, "Could not delete the document."));
    } finally {
      setDeletingId(null);
    }
  };

  const removeCollection = async () => {
    if (!activeCollection || deletingCollection) return;
    if (
      !window.confirm(
        `Delete the collection "${activeCollection.name}"? Documents in it are kept and moved out of the collection.`,
      )
    ) {
      return;
    }
    setDeletingCollection(true);
    setActionError(null);
    try {
      await deleteCollection(activeCollection.id);
      navigate("/");
    } catch (err) {
      setActionError(getErrorMessage(err, "Could not delete the collection."));
      setDeletingCollection(false);
    }
  };

  if (collectionResolving) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8" aria-label="Loading collection">
        <div className="h-4 w-28 animate-pulse rounded bg-slate-200" />
        <div className="mt-4 h-8 w-56 animate-pulse rounded bg-slate-200" />
        <div className="mt-8 h-44 animate-pulse rounded-2xl bg-white shadow-sm ring-1 ring-slate-200" />
        <div className="mt-6 h-64 animate-pulse rounded-2xl bg-white shadow-sm ring-1 ring-slate-200" />
      </div>
    );
  }

  if (collectionMissing) {
    return (
      <div className="mx-auto flex max-w-5xl flex-col items-center px-4 py-20 text-center sm:px-6 lg:px-8">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
          <FolderIcon className="h-6 w-6" />
        </div>
        <h1 className="mt-4 text-lg font-semibold text-slate-900">Collection not found</h1>
        <p className="mt-1 text-sm text-slate-500">
          This collection does not exist in the current workspace.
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

  const collectionNameById = new Map(collections.map((collection) => [collection.id, collection.name]));

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
      {activeCollection ? (
        <div className="mb-6">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 transition hover:text-slate-800"
          >
            <ArrowLeftIcon className="h-4 w-4" />
            All documents
          </Link>
          <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-indigo-600">
                <FolderIcon className="h-5 w-5" />
                <span className="text-xs font-semibold uppercase tracking-wider">Collection</span>
              </div>
              <h1 className="mt-1 truncate text-2xl font-semibold tracking-tight text-slate-900">
                {activeCollection.name}
              </h1>
              {activeCollection.description && (
                <p className="mt-1 text-sm text-slate-500">{activeCollection.description}</p>
              )}
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <Link
                to={`/search?collection=${activeCollection.id}`}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50"
              >
                <SearchIcon className="h-4 w-4" />
                Search collection
              </Link>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => void removeCollection()}
                  disabled={deletingCollection}
                  className="inline-flex items-center gap-2 rounded-lg border border-rose-200 bg-white px-3 py-2 text-sm font-medium text-rose-600 shadow-sm transition hover:bg-rose-50 disabled:opacity-50"
                >
                  <TrashIcon className="h-4 w-4" />
                  {deletingCollection ? "Deleting..." : "Delete"}
                </button>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-indigo-600">Vault</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">Your documents</h1>
            <p className="mt-1.5 max-w-2xl text-sm text-slate-500">
              Save PDFs, Word documents, and text files. Mnemo extracts, chunks, and indexes them so
              you can find anything again.
            </p>
          </div>
          <Link
            to="/search"
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-slate-800"
          >
            <SearchIcon className="h-4 w-4" />
            Search your vault
          </Link>
        </div>
      )}

      {actionError && <Alert className="mb-4">{actionError}</Alert>}

      {canEdit ? (
        <section className="mb-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <div className="mb-3">
            <h2 className="text-sm font-semibold text-slate-900">Add a document</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              It becomes searchable once the background pipeline finishes.
            </p>
          </div>
          <form onSubmit={handleUpload}>
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_220px]">
              <div
                onDragOver={(event) => {
                  event.preventDefault();
                  if (!uploading) setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={handleDrop}
                className={`flex flex-col items-center justify-center rounded-xl border border-dashed px-4 py-5 text-center transition ${
                  dragActive
                    ? "border-indigo-500 bg-indigo-50"
                    : "border-slate-300 bg-slate-50/60"
                } ${uploading ? "opacity-60" : ""}`}
              >
                <UploadIcon className="h-5 w-5 text-indigo-500" />
                {selectedFile ? (
                  <>
                    <p className="mt-2 max-w-full truncate text-sm font-medium text-slate-900">
                      {selectedFile.name}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">{formatFileSize(selectedFile.size)}</p>
                  </>
                ) : (
                  <>
                    <p className="mt-2 text-sm font-medium text-slate-800">
                      Drop a file here, or choose one
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      PDF, DOCX, TXT or Markdown · processed in the background
                    </p>
                  </>
                )}
                <div className="mt-3 flex items-center gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-sm transition hover:bg-slate-50">
                    {selectedFile ? "Choose another" : "Choose file"}
                    <input
                      ref={fileInputRef}
                      type="file"
                      className="sr-only"
                      accept=".pdf,.docx,.txt,.md,.markdown,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown"
                      disabled={uploading}
                      onChange={(event) => acceptFile(event.target.files?.[0] ?? null)}
                    />
                  </label>
                  {selectedFile && !uploading && (
                    <button
                      type="button"
                      onClick={clearSelectedFile}
                      className="rounded-lg px-2 py-1.5 text-xs font-medium text-slate-500 transition hover:bg-slate-200/60 hover:text-slate-700"
                    >
                      Remove
                    </button>
                  )}
                </div>
                <p className="sr-only" aria-live="polite">
                  {selectedFile ? `Selected ${selectedFile.name}` : "No file selected"}
                </p>
              </div>

              <div className="flex flex-col gap-3">
                <div>
                  <label
                    htmlFor="upload-collection"
                    className="mb-1 block text-xs font-medium text-slate-600"
                  >
                    Collection
                  </label>
                  <select
                    id="upload-collection"
                    value={uploadCollectionId}
                    onChange={(event) => setUploadCollectionId(event.target.value)}
                    disabled={uploading}
                    className="w-full rounded-lg border-0 bg-white px-3 py-2 text-sm text-slate-900 ring-1 ring-inset ring-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-60"
                  >
                    <option value="">No collection</option>
                    {collections.map((collection) => (
                      <option key={collection.id} value={collection.id}>
                        {collection.name}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="submit"
                  disabled={!selectedFile || uploading}
                  className="mt-auto inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {uploading ? (
                    <>
                      <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                      Uploading...
                    </>
                  ) : (
                    <>
                      <UploadIcon className="h-4 w-4" />
                      Upload
                    </>
                  )}
                </button>
              </div>
            </div>

            {uploadError && (
              <Alert className="mt-3">
                {uploadError.message}{" "}
                {uploadError.existingDocumentId && (
                  <Link
                    to={`/documents/${uploadError.existingDocumentId}`}
                    className="font-medium underline"
                  >
                    Open the existing document
                  </Link>
                )}
              </Alert>
            )}

            {uploadSuccess && (
              <Alert tone="success" className="mt-3">
                Uploaded <span className="font-medium">{uploadSuccess.title}</span>. Processing starts
                within about a minute.{" "}
                <Link to={`/documents/${uploadSuccess.documentId}`} className="font-medium underline">
                  View status
                </Link>
              </Alert>
            )}
          </form>
        </section>
      ) : (
        <Alert tone="info" className="mb-6">
          You have view-only access in this workspace. Uploading and deleting are disabled.
        </Alert>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              {activeCollection ? "Documents in this collection" : "All documents"}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {loading && documents.length === 0 ? "Loading..." : pluralize(documents.length, "document")}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadDocuments()}
            disabled={loading}
            title="Refresh documents"
            aria-label="Refresh documents"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshIcon className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        {loadError && (
          <div className="px-5 pt-4">
            <Alert>{loadError}</Alert>
          </div>
        )}

        {loading && documents.length === 0 ? (
          <div className="space-y-4 p-5" aria-label="Loading documents">
            {[0, 1, 2].map((row) => (
              <div key={row} className="flex items-center gap-3">
                <div className="h-10 w-10 animate-pulse rounded-lg bg-slate-100" />
                <div className="flex-1 space-y-2">
                  <div className="h-3.5 w-1/3 animate-pulse rounded bg-slate-100" />
                  <div className="h-3 w-1/4 animate-pulse rounded bg-slate-100" />
                </div>
              </div>
            ))}
          </div>
        ) : !loadError && documents.length === 0 ? (
          <div className="flex flex-col items-center px-6 py-12 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
              <FileIcon className="h-6 w-6" />
            </div>
            <h3 className="mt-4 text-sm font-semibold text-slate-900">
              {activeCollection ? "This collection is empty" : "Your vault is empty"}
            </h3>
            <p className="mt-1 max-w-sm text-sm text-slate-500">
              {canEdit
                ? "Upload your first document above — notes, papers, reports, or anything else you want to find again."
                : "No documents have been added to this workspace yet."}
            </p>
          </div>
        ) : documents.length > 0 ? (
          <ul className="divide-y divide-slate-100">
            {documents.map((document) => {
              const collectionName = document.collection_id
                ? collectionNameById.get(document.collection_id)
                : null;
              return (
                <li
                  key={document.id}
                  className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <span
                      className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[10px] font-bold tracking-wide ${documentTypeBadgeClassName(document.source_type)}`}
                    >
                      {documentTypeShortLabel(document.source_type)}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          to={`/documents/${document.id}`}
                          title={document.title}
                          className="max-w-full truncate text-sm font-medium text-slate-900 transition hover:text-indigo-600"
                        >
                          {document.title}
                        </Link>
                        <StatusBadge status={document.status} />
                      </div>
                      <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-500">
                        <span>{documentTypeLabel(document.source_type)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatFileSize(document.file_size)}</span>
                        <span aria-hidden="true">·</span>
                        <span title={formatDateTime(document.created_at)}>
                          {formatDate(document.created_at)}
                        </span>
                        {!activeCollection && collectionName && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 text-slate-500">
                              <FolderIcon className="h-3 w-3" />
                              {collectionName}
                            </span>
                          </>
                        )}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5 self-end sm:self-auto">
                    <Link
                      to={`/documents/${document.id}`}
                      className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50"
                    >
                      Details
                    </Link>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => void removeDocument(document)}
                        disabled={deletingId === document.id}
                        aria-label={`Delete ${document.title}`}
                        title="Delete document"
                        className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                      >
                        <TrashIcon className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : null}

        {collectionsError && collectionId && (
          <div className="px-5 pb-4">
            <Alert>
              {collectionsError}{" "}
              <button type="button" onClick={reloadCollections} className="font-medium underline">
                Try again
              </button>
            </Alert>
          </div>
        )}
      </section>
    </div>
  );
}
