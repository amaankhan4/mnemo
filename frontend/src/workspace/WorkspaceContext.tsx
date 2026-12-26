import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { api, getErrorMessage } from "../api/client";
import type { Collection, Workspace } from "../api/types";

const ACTIVE_WORKSPACE_KEY = "mnemo.workspace_id";

interface CollectionsState {
  workspaceId: string | null;
  items: Collection[];
  loading: boolean;
  error: string | null;
}

const EMPTY_COLLECTIONS: CollectionsState = {
  workspaceId: null,
  items: [],
  loading: false,
  error: null,
};

interface WorkspaceState {
  workspaces: Workspace[];
  active: Workspace | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
  selectWorkspace: (id: string) => void;
  collections: Collection[];
  collectionsLoading: boolean;
  collectionsError: string | null;
  reloadCollections: () => void;
  createCollection: (name: string) => Promise<Collection>;
  deleteCollection: (id: string) => Promise<void>;
}

const WorkspaceContext = createContext<WorkspaceState | null>(null);

function readStoredWorkspaceId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_WORKSPACE_KEY);
  } catch {
    return null;
  }
}

function storeWorkspaceId(id: string | null) {
  try {
    if (id) localStorage.setItem(ACTIVE_WORKSPACE_KEY, id);
    else localStorage.removeItem(ACTIVE_WORKSPACE_KEY);
  } catch {
    // Storage can be unavailable (private mode); the active workspace just won't persist.
  }
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [collectionsState, setCollectionsState] = useState<CollectionsState>(EMPTY_COLLECTIONS);
  const [collectionsReloadTick, setCollectionsReloadTick] = useState(0);

  const active = workspaces.find((workspace) => workspace.id === activeId) ?? null;
  const activeWorkspaceId = active?.id ?? null;

  // Lets async actions verify the user has not switched workspaces while they were in flight.
  const activeWorkspaceIdRef = useRef<string | null>(null);
  activeWorkspaceIdRef.current = activeWorkspaceId;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api<Workspace[]>("/workspaces")
      .then((loaded) => {
        if (cancelled) return;
        setWorkspaces(loaded);
        const stored = readStoredWorkspaceId();
        const next = loaded.find((workspace) => workspace.id === stored) ?? loaded[0] ?? null;
        setActiveId(next?.id ?? null);
        storeWorkspaceId(next?.id ?? null);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(getErrorMessage(err, "Could not load your workspaces."));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadTick]);

  useEffect(() => {
    if (!activeWorkspaceId) {
      setCollectionsState(EMPTY_COLLECTIONS);
      return;
    }
    let cancelled = false;
    const forWorkspace = activeWorkspaceId;
    setCollectionsState({ workspaceId: forWorkspace, items: [], loading: true, error: null });
    api<Collection[]>("/collections", { workspaceId: forWorkspace })
      .then((loaded) => {
        if (cancelled) return;
        setCollectionsState({
          workspaceId: forWorkspace,
          items: loaded,
          loading: false,
          error: null,
        });
      })
      .catch((err) => {
        if (cancelled) return;
        setCollectionsState({
          workspaceId: forWorkspace,
          items: [],
          loading: false,
          error: getErrorMessage(err, "Could not load collections."),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [activeWorkspaceId, collectionsReloadTick]);

  // Collections are only ever exposed for the workspace they were loaded for, so the
  // render right after a switch cannot briefly show the previous workspace's list.
  const collectionsMatch = collectionsState.workspaceId === activeWorkspaceId;
  const collections = collectionsMatch ? collectionsState.items : [];
  const collectionsLoading = collectionsMatch
    ? collectionsState.loading
    : activeWorkspaceId !== null;
  const collectionsError = collectionsMatch ? collectionsState.error : null;

  const selectWorkspace = useCallback(
    (id: string) => {
      if (!workspaces.some((workspace) => workspace.id === id)) return;
      setActiveId(id);
      storeWorkspaceId(id);
    },
    [workspaces],
  );

  const createCollection = useCallback(
    async (name: string): Promise<Collection> => {
      const forWorkspace = activeWorkspaceIdRef.current;
      if (!forWorkspace) throw new Error("No active workspace.");
      const created = await api<Collection>("/collections", {
        method: "POST",
        workspaceId: forWorkspace,
        body: JSON.stringify({ name }),
      });
      if (activeWorkspaceIdRef.current === forWorkspace) {
        setCollectionsState((prev) =>
          prev.workspaceId !== forWorkspace
            ? prev
            : {
                ...prev,
                items: [...prev.items, created].sort((a, b) => a.name.localeCompare(b.name)),
              },
        );
      }
      return created;
    },
    [],
  );

  const deleteCollection = useCallback(async (id: string): Promise<void> => {
    const forWorkspace = activeWorkspaceIdRef.current;
    if (!forWorkspace) throw new Error("No active workspace.");
    await api(`/collections/${id}`, { method: "DELETE", workspaceId: forWorkspace });
    if (activeWorkspaceIdRef.current === forWorkspace) {
      setCollectionsState((prev) =>
        prev.workspaceId !== forWorkspace
          ? prev
          : { ...prev, items: prev.items.filter((collection) => collection.id !== id) },
      );
    }
  }, []);

  const value = useMemo<WorkspaceState>(
    () => ({
      workspaces,
      active,
      loading,
      error,
      reload: () => setReloadTick((tick) => tick + 1),
      selectWorkspace,
      collections,
      collectionsLoading,
      collectionsError,
      reloadCollections: () => setCollectionsReloadTick((tick) => tick + 1),
      createCollection,
      deleteCollection,
    }),
    [
      workspaces,
      active,
      loading,
      error,
      selectWorkspace,
      collections,
      collectionsLoading,
      collectionsError,
      createCollection,
      deleteCollection,
    ],
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceState {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error("useWorkspace must be used within WorkspaceProvider");
  return context;
}
