import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { makeCollection, makeDocument, makeStatus, personalWorkspace, renderVault } from "../test/harness";
import { apiError, jsonResponse, noContent, type MockRequest } from "../test/mockApi";

function detailRequests(calls: MockRequest[]): MockRequest[] {
  return calls.filter((call) => call.path === "/documents/doc-1");
}

describe("DocumentDetailPage", () => {
  it("shows document metadata and pipeline progress, then updates when polling sees it ready", async () => {
    const setIntervalSpy = vi.spyOn(window, "setInterval");
    const clearIntervalSpy = vi.spyOn(window, "clearInterval");
    let processed = false;
    const { calls } = renderVault({
      route: "/documents/doc-1",
      collections: [makeCollection({ id: "col-1", name: "Research" })],
      handler: (request) => {
        if (request.method === "GET" && request.path === "/documents/doc-1") {
          return jsonResponse(
            makeDocument({
              id: "doc-1",
              title: "Quarterly notes.pdf",
              collection_id: "col-1",
              status: processed ? "ready" : "pending",
            }),
          );
        }
        if (request.method === "GET" && request.path === "/documents/doc-1/status") {
          return jsonResponse(
            makeStatus("doc-1", {
              status: processed ? "ready" : "pending",
              job_status: processed ? "completed" : "pending",
              attempts: processed ? 1 : 0,
            }),
          );
        }
        throw new Error(`Unexpected ${request.method} ${request.path}`);
      },
    });

    expect(
      await screen.findByRole("heading", { level: 1, name: "Quarterly notes.pdf" }),
    ).toBeTruthy();
    expect(screen.getByText("Queued")).toBeTruthy();
    expect(screen.getByText(/Queued for processing\./)).toBeTruthy();
    expect(screen.getByText("Waiting to be dispatched")).toBeTruthy();
    expect(screen.getByText("In progress")).toBeTruthy();
    expect(screen.getByText("Research")).toBeTruthy();
    expect(screen.getByText("2.0 KB")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to collection" }).getAttribute("href")).toBe(
      "/collections/col-1",
    );

    const callIndex = setIntervalSpy.mock.calls.findIndex((call) => call[1] === 3000);
    expect(callIndex).toBeGreaterThanOrEqual(0);
    const poll = setIntervalSpy.mock.calls[callIndex][0] as () => void;
    const intervalId = setIntervalSpy.mock.results[callIndex].value;

    processed = true;
    await act(async () => {
      poll();
    });

    expect(await screen.findByText("Ready")).toBeTruthy();
    expect(screen.getByText("Complete")).toBeTruthy();
    expect(screen.getByText("Completed")).toBeTruthy();
    expect(screen.getByText(/Indexed and searchable/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Search Research" }).getAttribute("href")).toBe(
      "/search?collection=col-1",
    );
    await waitFor(() => expect(clearIntervalSpy).toHaveBeenCalledWith(intervalId));
    expect(detailRequests(calls)).toHaveLength(2);
  });

  it("shows the failure reason and stops polling for a failed document", async () => {
    const setIntervalSpy = vi.spyOn(window, "setInterval");
    renderVault({
      route: "/documents/doc-1",
      handler: (request) => {
        if (request.method === "GET" && request.path === "/documents/doc-1") {
          return jsonResponse(makeDocument({ id: "doc-1", status: "failed" }));
        }
        if (request.method === "GET" && request.path === "/documents/doc-1/status") {
          return jsonResponse(
            makeStatus("doc-1", {
              status: "failed",
              job_status: "failed",
              attempts: 3,
              error_message: "Could not extract text from the document.",
            }),
          );
        }
        throw new Error(`Unexpected ${request.method} ${request.path}`);
      },
    });

    const failure = await screen.findByRole("alert");
    expect(failure.textContent).toContain("What went wrong:");
    expect(failure.textContent).toContain("Could not extract text from the document.");
    expect(screen.getByText(/Processing failed\. The details below/)).toBeTruthy();
    expect(screen.getByText("Stopped")).toBeTruthy();
    expect(screen.getAllByText("Failed")).toHaveLength(2);
    expect(screen.queryByRole("link", { name: /^Search/ })).toBeNull();
    expect(setIntervalSpy.mock.calls.some((call) => call[1] === 3000)).toBe(false);
  });

  it("explains the last attempt while a failed job waits to retry", async () => {
    renderVault({
      route: "/documents/doc-1",
      handler: (request) => {
        if (request.method === "GET" && request.path === "/documents/doc-1") {
          return jsonResponse(makeDocument({ id: "doc-1", status: "retry_pending" }));
        }
        if (request.method === "GET" && request.path === "/documents/doc-1/status") {
          return jsonResponse(
            makeStatus("doc-1", {
              status: "retry_pending",
              job_status: "retry_pending",
              attempts: 1,
              error_message: "Embedding timed out.",
            }),
          );
        }
        throw new Error(`Unexpected ${request.method} ${request.path}`);
      },
    });

    expect(await screen.findByText("Retrying")).toBeTruthy();
    const retryNotice = screen.getByRole("status");
    expect(retryNotice.textContent).toContain("Last attempt:");
    expect(retryNotice.textContent).toContain("Embedding timed out.");
    expect(screen.getByText("Waiting for a retry")).toBeTruthy();
    expect(screen.getByText(/queued for another attempt/)).toBeTruthy();
  });

  it("deletes the document after confirmation and returns to its collection", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("confirm", vi.fn(() => true));
    const { calls } = renderVault({
      route: "/documents/doc-1",
      collections: [makeCollection({ id: "col-1", name: "Research" })],
      handler: (request) => {
        if (request.method === "GET" && request.path === "/documents/doc-1") {
          return jsonResponse(
            makeDocument({ id: "doc-1", title: "Quarterly notes.pdf", collection_id: "col-1" }),
          );
        }
        if (request.method === "GET" && request.path === "/documents/doc-1/status") {
          return jsonResponse(makeStatus("doc-1"));
        }
        if (request.method === "DELETE" && request.path === "/documents/doc-1") {
          return noContent();
        }
        if (request.method === "GET" && request.path === "/documents?collection_id=col-1") {
          return jsonResponse([]);
        }
        throw new Error(`Unexpected ${request.method} ${request.path}`);
      },
    });

    await screen.findByRole("heading", { level: 1, name: "Quarterly notes.pdf" });
    await user.click(screen.getByRole("button", { name: "Delete" }));

    expect(await screen.findByRole("heading", { name: "Research" })).toBeTruthy();
    expect(await screen.findByText("This collection is empty")).toBeTruthy();
    const deletion = calls.find((call) => call.method === "DELETE");
    expect(deletion?.path).toBe("/documents/doc-1");
    expect(deletion?.headers.get("X-Workspace-Id")).toBe("ws-personal");
  });

  it("hides the delete action for viewers", async () => {
    renderVault({
      route: "/documents/doc-1",
      workspaces: [{ ...personalWorkspace, role: "viewer" }],
      handler: (request) => {
        if (request.method === "GET" && request.path === "/documents/doc-1") {
          return jsonResponse(makeDocument({ id: "doc-1" }));
        }
        if (request.method === "GET" && request.path === "/documents/doc-1/status") {
          return jsonResponse(makeStatus("doc-1"));
        }
        throw new Error(`Unexpected ${request.method} ${request.path}`);
      },
    });

    await screen.findByRole("heading", { level: 1, name: "Quarterly notes.pdf" });
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });

  it("shows a not found state for a document outside the workspace", async () => {
    renderVault({
      route: "/documents/doc-1",
      handler: (request) => {
        if (request.path === "/documents/doc-1" || request.path === "/documents/doc-1/status") {
          return apiError(404, "DOCUMENT_NOT_FOUND", "The requested document was not found.");
        }
        throw new Error(`Unexpected ${request.method} ${request.path}`);
      },
    });

    expect(await screen.findByText("Document not found")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to vault" }).getAttribute("href")).toBe("/");
  });

  it("shows a load error and retries on demand", async () => {
    const user = userEvent.setup();
    let detailAttempts = 0;
    renderVault({
      route: "/documents/doc-1",
      handler: (request) => {
        if (request.method === "GET" && request.path === "/documents/doc-1") {
          detailAttempts += 1;
          if (detailAttempts === 1) {
            return apiError(500, "INTERNAL_ERROR", "Something went wrong on our side.");
          }
          return jsonResponse(makeDocument({ id: "doc-1" }));
        }
        if (request.method === "GET" && request.path === "/documents/doc-1/status") {
          return jsonResponse(makeStatus("doc-1"));
        }
        throw new Error(`Unexpected ${request.method} ${request.path}`);
      },
    });

    expect(await screen.findByText(/Something went wrong on our side\./)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Quarterly notes.pdf" }),
    ).toBeTruthy();
    expect(detailAttempts).toBe(2);
  });
});
