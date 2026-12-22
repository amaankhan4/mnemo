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
