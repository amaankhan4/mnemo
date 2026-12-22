import { useEffect, useState, type FormEvent } from "react";
import { api } from "../api/client";
import type { Collection, Workspace } from "../api/types";
import { useAuth } from "../auth/AuthContext";

export default function DashboardPage() {
  const { user, logout } = useAuth();
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [active, setActive] = useState<Workspace | null>(null);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Workspace[]>("/workspaces")
      .then((loaded) => {
        setWorkspaces(loaded);
        setActive(loaded[0] ?? null);
      })
      .catch((err) => setError(err.message));
  }, []);

  useEffect(() => {
    if (!active) return;
    setCollections([]);
    api<Collection[]>("/collections", { workspaceId: active.id })
      .then(setCollections)
      .catch((err) => setError(err.message));
  }, [active]);

  const createCollection = async (event: FormEvent) => {
    event.preventDefault();
    if (!active || !name.trim()) return;
    try {
      const created = await api<Collection>("/collections", {
        method: "POST",
        workspaceId: active.id,
        body: JSON.stringify({ name }),
      });
      setCollections((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
      setName("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create collection");
    }
  };

  const removeCollection = async (id: string) => {
    if (!active) return;
    try {
      await api(`/collections/${id}`, { method: "DELETE", workspaceId: active.id });
      setCollections((prev) => prev.filter((collection) => collection.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete collection");
    }
  };

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="flex items-center justify-between border-b bg-white px-6 py-3">
        <h1 className="text-lg font-semibold">Mnemo</h1>
        <div className="flex items-center gap-3 text-sm text-gray-600">
          {user?.display_name}
          <button className="rounded border px-3 py-1" onClick={logout}>
            Log out
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-6 p-6">
        <div className="flex items-center gap-3">
          <label className="text-sm text-gray-500" htmlFor="workspace">
            Workspace
          </label>
          <select
            id="workspace"
            className="rounded border bg-white px-3 py-1.5"
            value={active?.id ?? ""}
            onChange={(event) =>
              setActive(workspaces.find((workspace) => workspace.id === event.target.value) ?? null)
            }
          >
            {workspaces.map((workspace) => (
              <option key={workspace.id} value={workspace.id}>
                {workspace.name} ({workspace.role})
              </option>
            ))}
          </select>
        </div>

        {error && <p className="text-sm text-red-600">{error}</p>}

        <section className="rounded-xl bg-white p-6 shadow">
          <h2 className="mb-4 text-base font-medium">Collections</h2>
          <form className="mb-4 flex gap-2" onSubmit={createCollection}>
            <input
              className="flex-1 rounded border px-3 py-2"
              placeholder="New collection name"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            <button className="rounded bg-gray-900 px-4 py-2 text-white" type="submit">
              Add
            </button>
          </form>
          {collections.length === 0 ? (
            <p className="text-sm text-gray-500">No collections yet.</p>
          ) : (
            <ul className="divide-y">
              {collections.map((collection) => (
                <li key={collection.id} className="flex items-center justify-between py-2">
                  <span>{collection.name}</span>
                  <button className="text-sm text-red-600" onClick={() => removeCollection(collection.id)}>
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}
