import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { Collection, Workspace } from "../api/types";
import { jsonResponse, mockFetch } from "../test/mockApi";
import { WorkspaceProvider, useWorkspace } from "./WorkspaceContext";

const personal: Workspace = {
  id: "ws-personal",
  name: "Personal",
  workspace_type: "personal",
  owner_id: "user-1",
  role: "owner",
};

const team: Workspace = {
  id: "ws-team",
  name: "Team",
  workspace_type: "team",
  owner_id: "user-1",
  role: "owner",
};

function makeCollection(id: string, workspaceId: string, name: string): Collection {
  return {
    id,
    workspace_id: workspaceId,
    parent_id: null,
    name,
    description: null,
    created_at: "2026-12-01T10:00:00Z",
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function Probe() {
  const { active, collections, collectionsLoading, selectWorkspace, createCollection, deleteCollection } =
    useWorkspace();
  return (
    <div>
      <p data-testid="active">{active?.name ?? "none"}</p>
      <p data-testid="collections">{collections.map((collection) => collection.name).join(",")}</p>
      <p data-testid="loading">{String(collectionsLoading)}</p>
      <p data-testid="collection-names">
        {collections.map((collection) => `${collection.name}:${collection.workspace_id}`).join(",")}
      </p>
      <button type="button" onClick={() => selectWorkspace("ws-team")}>
        Switch to team
      </button>
      <button type="button" onClick={() => selectWorkspace("ws-personal")}>
        Switch to personal
      </button>
      <button
        type="button"
        onClick={() => {
          void createCollection("Alpha").catch(() => undefined);
        }}
      >
        Create
      </button>
      <button
        type="button"
        onClick={() => {
          void deleteCollection("col-1").catch(() => undefined);
        }}
      >
        Delete first
      </button>
    </div>
  );
}

function renderProbe() {
  return render(
    <WorkspaceProvider>
      <Probe />
    </WorkspaceProvider>,
  );
}

describe("WorkspaceProvider", () => {
  it("shows no stale collections while the newly selected workspace's list loads", async () => {
    const user = userEvent.setup();
    const teamCollections = deferred<Collection[]>();
    const { calls } = mockFetch((request) => {
      const workspaceId = request.headers.get("X-Workspace-Id");
      if (request.method === "GET" && request.path === "/workspaces") {
        return jsonResponse([personal, team]);
      }
      if (request.method === "GET" && request.path === "/collections") {
        if (workspaceId === "ws-personal") {
          return jsonResponse([makeCollection("col-1", "ws-personal", "Research")]);
        }
        if (workspaceId === "ws-team") return teamCollections.promise.then(jsonResponse);
      }
      throw new Error(`Unexpected ${request.method} ${request.path}`);
    });

    renderProbe();

    expect(await screen.findByText("Research")).toBeTruthy();
    expect(screen.getByTestId("active").textContent).toBe("Personal");

    await user.click(screen.getByRole("button", { name: "Switch to team" }));

    // The render immediately after the switch already hides the old list.
    expect(screen.getByTestId("active").textContent).toBe("Team");
    expect(screen.getByTestId("collections").textContent).toBe("");
    expect(screen.getByTestId("loading").textContent).toBe("true");

    await act(async () => {
      teamCollections.resolve([makeCollection("col-2", "ws-team", "Team Docs")]);
    });

    expect(await screen.findByText("Team Docs", {}, { timeout: 2000 })).toBeTruthy();
    expect(screen.getByTestId("collection-names").textContent).toBe("Team Docs:ws-team");
    expect(screen.getByTestId("loading").textContent).toBe("false");

    const collectionRequests = calls.filter((call) => call.path === "/collections");
    expect(collectionRequests.map((call) => call.headers.get("X-Workspace-Id"))).toEqual([
      "ws-personal",
      "ws-team",
    ]);
  });

  it("ignores a collections response from a workspace the user already left", async () => {
    const user = userEvent.setup();
    const personalCollections = deferred<Collection[]>();
    mockFetch((request) => {
      const workspaceId = request.headers.get("X-Workspace-Id");
      if (request.method === "GET" && request.path === "/workspaces") {
        return jsonResponse([personal, team]);
      }
      if (request.method === "GET" && request.path === "/collections") {
        if (workspaceId === "ws-personal") return personalCollections.promise.then(jsonResponse);
        return jsonResponse([makeCollection("col-2", "ws-team", "Team Docs")]);
      }
      throw new Error(`Unexpected ${request.method} ${request.path}`);
    });

    renderProbe();
    await screen.findByTestId("active");
    await waitFor(() => expect(screen.getByTestId("active").textContent).toBe("Personal"));
    expect(screen.getByTestId("loading").textContent).toBe("true");

    // Switching before Personal's collections load: the Team response wins.
    await user.click(screen.getByRole("button", { name: "Switch to team" }));
    expect(await screen.findByText("Team Docs")).toBeTruthy();

    await act(async () => {
      personalCollections.resolve([makeCollection("col-1", "ws-personal", "Research")]);
    });

    expect(screen.getByTestId("collections").textContent).toBe("Team Docs");
    expect(screen.queryByText("Research")).toBeNull();
  });

  it("does not add a collection created in a workspace the user already left", async () => {
    const user = userEvent.setup();
    const created = deferred<Collection>();
    const { calls } = mockFetch((request) => {
      const workspaceId = request.headers.get("X-Workspace-Id");
      if (request.method === "GET" && request.path === "/workspaces") {
        return jsonResponse([personal, team]);
      }
      if (request.method === "GET" && request.path === "/collections") {
        if (workspaceId === "ws-personal") {
          return jsonResponse([makeCollection("col-1", "ws-personal", "Research")]);
        }
        return jsonResponse([makeCollection("col-2", "ws-team", "Team Docs")]);
      }
      if (request.method === "POST" && request.path === "/collections") {
        expect(workspaceId).toBe("ws-personal");
        return created.promise.then((value) => jsonResponse(value, 201));
      }
      throw new Error(`Unexpected ${request.method} ${request.path}`);
    });

    renderProbe();
    expect(await screen.findByText("Research")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() =>
      expect(calls.some((call) => call.method === "POST" && call.path === "/collections")).toBe(true),
    );

    await user.click(screen.getByRole("button", { name: "Switch to team" }));
    expect(await screen.findByText("Team Docs")).toBeTruthy();

    await act(async () => {
      created.resolve(makeCollection("col-new", "ws-personal", "New"));
    });

    expect(screen.getByTestId("collections").textContent).toBe("Team Docs");
    expect(screen.getByTestId("collection-names").textContent).toBe("Team Docs:ws-team");
  });

  it("updates the list after creating in the active workspace", async () => {
    const user = userEvent.setup();
    mockFetch((request) => {
      if (request.method === "GET" && request.path === "/workspaces") {
        return jsonResponse([personal]);
      }
      if (request.method === "GET" && request.path === "/collections") {
        return jsonResponse([makeCollection("col-1", "ws-personal", "Research")]);
      }
      if (request.method === "POST" && request.path === "/collections") {
        expect(request.headers.get("X-Workspace-Id")).toBe("ws-personal");
        expect(request.json()).toEqual({ name: "Alpha" });
        return jsonResponse(makeCollection("col-2", "ws-personal", "Alpha"), 201);
      }
      throw new Error(`Unexpected ${request.method} ${request.path}`);
    });

    renderProbe();
    expect(await screen.findByText("Research")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() =>
      expect(screen.getByTestId("collections").textContent).toBe("Alpha,Research"),
    );
  });
});
