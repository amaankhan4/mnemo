export type WorkspaceRole = "owner" | "admin" | "member" | "viewer";

export interface User {
  id: string;
  email: string;
  display_name: string;
  timezone: string;
}

export interface Workspace {
  id: string;
  name: string;
  workspace_type: string;
  owner_id: string;
  role: WorkspaceRole;
}

export interface Collection {
  id: string;
  workspace_id: string;
  parent_id: string | null;
  name: string;
  description: string | null;
  created_at: string;
}

export interface AuthTokens {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  user: User;
}

export type DocumentStatus =
  | "pending"
  | "processing"
  | "indexing"
  | "ready"
  | "retry_pending"
  | "failed";

export interface DocumentItem {
  id: string;
  workspace_id: string;
  collection_id: string | null;
  title: string;
  source_type: string;
  mime_type: string;
  file_size: number;
  status: DocumentStatus;
  created_at: string;
}

export interface DocumentStatusResponse {
  document_id: string;
  job_id: string | null;
  status: DocumentStatus;
  job_status: string | null;
  attempts: number | null;
  error_message: string | null;
}

export interface UploadResponse {
  document_id: string;
  job_id: string;
  status: string;
  message: string;
}

export type SearchMode = "keyword" | "semantic" | "hybrid";

export interface SearchFilters {
  collection_ids?: string[];
  document_types?: string[];
  created_after?: string | null;
}

export interface SearchRequestPayload {
  query: string;
  mode: SearchMode;
  filters: SearchFilters;
  page: number;
  page_size: number;
}

export interface SearchResult {
  document_id: string;
  chunk_id: string;
  title: string;
  snippet: string;
  page_number: number | null;
  score: number;
  source_type: string;
}

export interface SearchPagination {
  page: number;
  page_size: number;
  total: number;
}

export interface SearchResponse {
  results: SearchResult[];
  pagination: SearchPagination;
}
