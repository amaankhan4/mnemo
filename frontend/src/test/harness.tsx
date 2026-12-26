import { render } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { Collection, DocumentItem, DocumentStatusResponse, Workspace } from "../api/types";
import DocumentDetailPage from "../pages/DocumentDetailPage";
import DocumentsPage from "../pages/DocumentsPage";
import SearchPage from "../pages/SearchPage";
import { WorkspaceProvider } from "../workspace/WorkspaceContext";
import { apiError, jsonResponse, mockFetch, type MockHandler } from "./mockApi";

export const personalWorkspace: Workspace = {
  id: "ws-personal",
  name: "Personal",
  workspace_type: "personal",
  owner_id: "user-1",
  role: "owner",
};

export const teamWorkspace: Workspace = {
  id: "ws-team",
  name: "Team",
  workspace_type: "team",
  owner_id: "user-1",
  role: "member",
};

export function makeCollection(overrides: Partial<Collection> = {}): Collection {
  return {
    id: "col-1",
    workspace_id: "ws-personal",
    parent_id: null,
    name: "Research",
    description: null,
    created_at: "2026-12-01T10:00:00Z",
    ...overrides,
  };
}

export function makeDocument(overrides: Partial<DocumentItem> = {}): DocumentItem {
  return {
    id: "doc-1",
    workspace_id: "ws-personal",
    collection_id: null,
    title: "Quarterly notes.pdf",
    source_type: "pdf",
    mime_type: "application/pdf",
    file_size: 2048,
    status: "ready",
    created_at: "2026-12-10T09:30:00Z",
    ...overrides,
  };
}

export function makeStatus(
  documentId: string,
  overrides: Partial<DocumentStatusResponse> = {},
): DocumentStatusResponse {
  return {
    document_id: documentId,
    job_id: "job-1",
    status: "ready",
    job_status: "completed",
    attempts: 1,
    error_message: null,
    ...overrides,
  };
}

interface RenderVaultOptions {
  route?: string;
  handler?: MockHandler;
  workspaces?: Workspace[];
  collections?: Collection[];
}

/**
 * Render the vault screens inside the real WorkspaceProvider and router.
 * /workspaces and /collections are served from fixtures; every other request
 * goes to `handler`. Any unexpected request fails loudly as a 500.
 */
export function renderVault({
  route = "/",
  handler,
  workspaces = [personalWorkspace],
  collections = [],
}: RenderVaultOptions = {}) {
  const api = mockFetch((request) => {
    if (request.method === "GET" && request.path === "/workspaces") {
      return jsonResponse(workspaces);
    }
    if (request.method === "GET" && request.path === "/collections") {
      const workspaceId = request.headers.get("X-Workspace-Id");
      return jsonResponse(collections.filter((item) => item.workspace_id === workspaceId));
    }
    if (handler) return handler(request);
    return apiError(500, "UNHANDLED_TEST_REQUEST", `Unexpected ${request.method} ${request.path}`);
  });

  const view = render(
    <MemoryRouter initialEntries={[route]}>
      <WorkspaceProvider>
        <Routes>
          <Route path="/" element={<DocumentsPage />} />
          <Route path="/collections/:collectionId" element={<DocumentsPage />} />
          <Route path="/documents/:documentId" element={<DocumentDetailPage />} />
          <Route path="/search" element={<SearchPage />} />
        </Routes>
      </WorkspaceProvider>
    </MemoryRouter>,
  );

  return { ...view, ...api };
}
