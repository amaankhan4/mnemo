import { useState, type FormEvent, type ReactNode } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { getErrorMessage } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { useWorkspace } from "../workspace/WorkspaceContext";
import {
  BrandMark,
  FolderIcon,
  LogOutIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  VaultIcon,
} from "./Icons";

function CenteredState({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 text-sm text-slate-600">
      {children}
    </div>
  );
}

function mainNavClass({ isActive }: { isActive: boolean }) {
  return `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition ${
    isActive ? "bg-white/10 text-white" : "text-slate-300 hover:bg-white/5 hover:text-white"
  }`;
}

function collectionNavClass({ isActive }: { isActive: boolean }) {
  return `flex min-w-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm transition ${
    isActive ? "bg-white/10 text-white" : "text-slate-300 hover:bg-white/5 hover:text-white"
  }`;
}

export default function AppShell() {
  const { user, logout } = useAuth();
  const {
    workspaces,
    active,
    loading,
    error,
    reload,
    selectWorkspace,
    collections,
    collectionsLoading,
    collectionsError,
    reloadCollections,
    createCollection,
  } = useWorkspace();
  const navigate = useNavigate();
  const [newCollection, setNewCollection] = useState("");
  const [creatingCollection, setCreatingCollection] = useState(false);
  const [collectionFormError, setCollectionFormError] = useState<string | null>(null);

  const canEdit = active ? active.role !== "viewer" : false;

  const handleWorkspaceChange = (id: string) => {
    selectWorkspace(id);
    navigate("/");
  };

  const submitCollection = async (event: FormEvent) => {
    event.preventDefault();
    const name = newCollection.trim();
    if (!name || creatingCollection) return;
    setCreatingCollection(true);
    setCollectionFormError(null);
    try {
      await createCollection(name);
      setNewCollection("");
    } catch (err) {
      setCollectionFormError(getErrorMessage(err, "Could not create the collection."));
    } finally {
      setCreatingCollection(false);
    }
  };

  if (loading) {
    return (
      <CenteredState>
        <span className="mr-2.5 h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-indigo-600" />
        Opening your vault...
      </CenteredState>
    );
  }

  if (error) {
    return (
      <CenteredState>
        <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
          <p className="font-medium text-slate-900">Could not open your vault</p>
          <p className="mt-1.5 text-sm text-slate-500">{error}</p>
          <button
            type="button"
            onClick={reload}
            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800"
          >
            <RefreshIcon className="h-4 w-4" />
            Try again
          </button>
        </div>
      </CenteredState>
    );
  }

  if (!active) {
    return (
      <CenteredState>
        <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
          <p className="font-medium text-slate-900">No workspace found</p>
          <p className="mt-1.5 text-sm text-slate-500">
            Your account is not a member of any workspace yet.
          </p>
          <button
            type="button"
            onClick={() => void logout()}
            className="mt-4 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
          >
            Sign out
          </button>
        </div>
      </CenteredState>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 md:flex">
      <aside className="flex flex-col gap-5 bg-slate-900 px-4 py-5 text-slate-100 md:sticky md:top-0 md:h-screen md:w-64 md:shrink-0 md:gap-6 md:overflow-y-auto md:px-5 md:py-6">
        <div className="flex items-center gap-3">
          <BrandMark className="h-9 w-9" />
          <div>
            <p className="text-base font-semibold tracking-tight text-white">Mnemo</p>
            <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-slate-400">
              Personal vault
            </p>
          </div>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <label
              htmlFor="workspace-select"
              className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400"
            >
              Workspace
            </label>
            <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-medium capitalize text-slate-300">
              {active.role}
            </span>
          </div>
          <select
            id="workspace-select"
            value={active.id}
            onChange={(event) => handleWorkspaceChange(event.target.value)}
            className="w-full rounded-lg border-0 bg-slate-800 px-3 py-2 text-sm text-slate-100 ring-1 ring-inset ring-white/10 focus:outline-none focus:ring-2 focus:ring-indigo-400"
          >
            {workspaces.map((workspace) => (
              <option key={workspace.id} value={workspace.id} className="bg-slate-900">
                {workspace.name}
              </option>
            ))}
          </select>
        </div>

        <nav aria-label="Main" className="grid grid-cols-2 gap-1.5 md:flex md:flex-col">
          <NavLink to="/" end className={mainNavClass}>
            <VaultIcon className="h-4 w-4 shrink-0" />
            Vault
          </NavLink>
          <NavLink to="/search" className={mainNavClass}>
            <SearchIcon className="h-4 w-4 shrink-0" />
            Search
          </NavLink>
        </nav>

        <div className="min-h-0">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400">
            Collections
          </p>

          {collectionsError ? (
            <div className="rounded-lg border border-white/10 bg-white/5 p-2.5 text-xs text-slate-300">
              <p>{collectionsError}</p>
              <button
                type="button"
                onClick={reloadCollections}
                className="mt-1.5 inline-flex items-center gap-1 text-indigo-300 transition hover:text-indigo-200"
              >
                <RefreshIcon className="h-3 w-3" />
                Retry
              </button>
            </div>
          ) : collectionsLoading ? (
            <div className="space-y-1.5" aria-label="Loading collections">
              <div className="h-7 animate-pulse rounded-lg bg-white/5" />
              <div className="h-7 w-4/5 animate-pulse rounded-lg bg-white/5" />
            </div>
          ) : collections.length === 0 ? (
            <p className="px-1 text-xs text-slate-500">No collections yet.</p>
          ) : (
            <div className="flex max-h-44 flex-wrap gap-1 overflow-y-auto pr-1 md:max-h-64 md:flex-col md:flex-nowrap">
              {collections.map((collection) => (
                <NavLink
                  key={collection.id}
                  to={`/collections/${collection.id}`}
                  title={collection.name}
                  className={collectionNavClass}
                >
                  <FolderIcon className="h-4 w-4 shrink-0 text-slate-400" />
                  <span className="truncate">{collection.name}</span>
                </NavLink>
              ))}
            </div>
          )}

          {canEdit ? (
            <form onSubmit={submitCollection} className="mt-2.5">
              <div className="flex gap-1.5">
                <input
                  value={newCollection}
                  onChange={(event) => setNewCollection(event.target.value)}
                  placeholder="New collection"
                  aria-label="New collection name"
                  maxLength={100}
                  className="min-w-0 flex-1 rounded-lg border-0 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-100 ring-1 ring-inset ring-white/10 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-400"
                />
                <button
                  type="submit"
                  disabled={!newCollection.trim() || creatingCollection}
                  aria-label="Create collection"
                  title="Create collection"
                  className="inline-flex items-center justify-center rounded-lg bg-white/10 px-2 text-slate-100 transition hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <PlusIcon className="h-3.5 w-3.5" />
                </button>
              </div>
              {collectionFormError && <p className="mt-1.5 text-xs text-rose-300">{collectionFormError}</p>}
            </form>
          ) : (
            <p className="mt-2 text-xs text-slate-500">View-only access.</p>
          )}
        </div>

        <div className="mt-auto flex items-center justify-between gap-3 border-t border-white/10 pt-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-xs font-semibold text-white">
              {(user?.display_name || user?.email || "?").slice(0, 1).toUpperCase()}
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-white">{user?.display_name}</p>
              <p className="truncate text-xs text-slate-400">{user?.email}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void logout()}
            aria-label="Sign out"
            title="Sign out"
            className="rounded-lg p-2 text-slate-400 transition hover:bg-white/10 hover:text-white"
          >
            <LogOutIcon className="h-4 w-4" />
          </button>
        </div>
      </aside>

      <main className="min-w-0 flex-1">
        <Outlet />
      </main>
    </div>
  );
}
