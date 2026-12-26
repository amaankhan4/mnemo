import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { DocumentItem } from "../api/types";
import { makeCollection, makeDocument, personalWorkspace, renderVault } from "../test/harness";
import { apiError, jsonResponse, noContent, type MockRequest } from "../test/mockApi";

function getRequests(calls: MockRequest[]): MockRequest[] {
  return calls.filter((call) => call.method === "GET" && call.path.startsWith("/documents"));
}

describe("DocumentsPage", () => {
  it("lists documents for the active workspace with status and collection metadata", async () => {
    const { calls } = renderVault({
      collections: [makeCollection({ id: "col-1", name: "Research" })],
      handler: (request) => {
        if (request.method === "GET" && request.path === "/documents") {
          return jsonResponse([
            makeDocument({ id: "doc-1", title: "Quarterly notes.pdf", collection_id: "col-1" }),
            makeDocument({
              id: "doc-2",
              title: "Voice memo.txt",
              source_type: "text",
              mime_type: "text/plain",
              file_size: 512,
              status: "pending",
            }),
          ]);
        }
        throw new Error(`Unexpected ${request.method} ${request.path}`);
      },
    });

    expect(await screen.findByRole("link", { name: "Quarterly notes.pdf" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Voice memo.txt" })).toBeTruthy();
    expect(screen.getByText("2 documents")).toBeTruthy();
    expect(screen.getByText("Ready")).toBeTruthy();
    expect(screen.getByText("Queued")).toBeTruthy();
    expect(screen.getByRole("option", { name: "Research" })).toBeTruthy();
    const firstRow = screen.getByRole("link", { name: "Quarterly notes.pdf" }).closest("li");
    expect(firstRow?.textContent).toContain("Research");
    expect(screen.getAllByText("2.0 KB")).toHaveLength(1);
    expect(screen.getByText("512 B")).toBeTruthy();

    const [documentsRequest] = getRequests(calls);
    expect(documentsRequest.path).toBe("/documents");
    expect(documentsRequest.headers.get("X-Workspace-Id")).toBe("ws-personal");
  });

  it("loads a collection view scoped by collection_id and defaults the upload target", async () => {
    const { calls } = renderVault({
      route: "/collections/col-1",
      collections: [
        makeCollection({ id: "col-1", name: "Research" }),
        makeCollection({ id: "col-2", name: "Inbox" }),
      ],
      handler: (request) => {
        if (request.method === "GET" && request.path === "/documents?collection_id=col-1") {
          return jsonResponse([
            makeDocument({ id: "doc-1", title: "Paper.pdf", collection_id: "col-1" }),
          ]);
        }
        throw new Error(`Unexpected ${request.method} ${request.path}`);
      },
    });

    expect(await screen.findByRole("heading", { name: "Research" })).toBeTruthy();
    expect(await screen.findByRole("link", { name: "Paper.pdf" })).toBeTruthy();
    expect(screen.getByText("Documents in this collection")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Search collection" }).getAttribute("href")).toBe(
      "/search?collection=col-1",
    );
    expect((screen.getByLabelText("Collection") as HTMLSelectElement).value).toBe("col-1");
    expect(getRequests(calls)[0].path).toBe("/documents?collection_id=col-1");
  });

  it("shows a not found state for a collection outside the workspace without listing documents", async () => {
    const { calls } = renderVault({
      route: "/collections/col-missing",
      collections: [makeCollection({ id: "col-1", name: "Research" })],
    });

    expect(await screen.findByText("Collection not found")).toBeTruthy();
    expect(getRequests(calls)).toHaveLength(0);
  });

  it("polls while a document is pending and stops once it is ready", async () => {
    const setIntervalSpy = vi.spyOn(window, "setInterval");
    const clearIntervalSpy = vi.spyOn(window, "clearInterval");
    let listings = 0;
    renderVault({
      handler: (request) => {
        if (request.method === "GET" && request.path === "/documents") {
          listings += 1;
          return jsonResponse([
            makeDocument({
              id: "doc-1",
              title: "Slow report.pdf",
              status: listings === 1 ? "pending" : "ready",
            }),
          ]);
        }
        throw new Error(`Unexpected ${request.method} ${request.path}`);
      },
    });

    expect(await screen.findByText("Queued")).toBeTruthy();

    const callIndex = setIntervalSpy.mock.calls.findIndex((call) => call[1] === 4000);
    expect(callIndex).toBeGreaterThanOrEqual(0);
    const poll = setIntervalSpy.mock.calls[callIndex][0] as () => void;
    const intervalId = setIntervalSpy.mock.results[callIndex].value;

    await act(async () => {
      poll();
    });

    expect(await screen.findByText("Ready")).toBeTruthy();
    await waitFor(() => expect(clearIntervalSpy).toHaveBeenCalledWith(intervalId));
    expect(listings).toBe(2);
  });

  it("uploads a file to the chosen collection, then refreshes the list", async () => {
    const user = userEvent.setup();
    let uploaded = false;
    const { calls } = renderVault({
      collections: [
        makeCollection({ id: "col-1", name: "Research" }),
        makeCollection({ id: "col-2", name: "Inbox" }),
      ],
      handler: (request) => {
        if (request.method === "GET" && request.path === "/documents") {
          return jsonResponse(
            uploaded
              ? [
                  makeDocument({
                    id: "doc-9",
                    title: "notes.txt",
                    source_type: "text",
                    mime_type: "text/plain",
                    status: "pending",
                  }),
                ]
              : [],
          );
        }
        if (request.method === "POST" && request.path === "/documents/upload") {
          uploaded = true;
          return jsonResponse(
            {
              document_id: "doc-9",
              job_id: "job-9",
              status: "pending",
              message: "Document accepted for processing.",
            },
            202,
          );
        }
        throw new Error(`Unexpected ${request.method} ${request.path}`);
      },
    });

    expect(await screen.findByText("Your vault is empty")).toBeTruthy();

    await user.selectOptions(screen.getByLabelText("Collection"), "col-1");
    const file = new File(["hello vault"], "notes.txt", { type: "text/plain" });
    await user.upload(screen.getByLabelText(/Choose file/i), file);
    expect(screen.getByText("11 B")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Upload" }));

    const success = await screen.findByText(/Uploaded/);
    expect(success.closest("[role='status']")?.textContent).toContain("notes.txt");
    expect(screen.getByRole("link", { name: "View status" }).getAttribute("href")).toBe(
      "/documents/doc-9",
    );
    expect(await screen.findByRole("link", { name: "notes.txt" })).toBeTruthy();

    const upload = calls.find((call) => call.path === "/documents/upload");
    expect(upload).toBeTruthy();
    expect(upload?.method).toBe("POST");
    expect(upload?.headers.get("X-Workspace-Id")).toBe("ws-personal");
    // The browser must generate the multipart boundary itself.
    expect(upload?.headers.get("Content-Type")).toBeNull();
    expect(upload?.body).toBeInstanceOf(FormData);
    const form = upload?.body as FormData;
    expect((form.get("file") as File).name).toBe("notes.txt");
    expect(form.get("collection_id")).toBe("col-1");

    expect(getRequests(calls)).toHaveLength(2);
  });

  it("links a duplicate upload to the existing document and keeps the file selected", async () => {
    const user = userEvent.setup();
    renderVault({
      handler: (request) => {
        if (request.method === "GET" && request.path === "/documents") {
          return jsonResponse([]);
        }
        if (request.method === "POST" && request.path === "/documents/upload") {
          return apiError(409, "DUPLICATE_DOCUMENT", "This file already exists in the workspace.", {
            existing_document_id: "doc-77",
          });
        }
        throw new Error(`Unexpected ${request.method} ${request.path}`);
      },
    });

    await screen.findByText("Your vault is empty");
    const file = new File(["duplicate"], "report.pdf", { type: "application/pdf" });
    await user.upload(screen.getByLabelText(/Choose file/i), file);
    await user.click(screen.getByRole("button", { name: "Upload" }));

    expect(await screen.findByText(/This file already exists in the workspace\./)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the existing document" }).getAttribute("href")).toBe(
      "/documents/doc-77",
    );
    // Still selected, so the user does not have to pick it again.
    expect(screen.getByText("9 B")).toBeTruthy();
  });

  it("explains a bodyless 413 from the proxy instead of showing a generic error", async () => {
    const user = userEvent.setup();
    renderVault({
      handler: (request) => {
        if (request.method === "GET" && request.path === "/documents") {
          return jsonResponse([]);
        }
        if (request.method === "POST" && request.path === "/documents/upload") {
          return new Response(null, { status: 413 });
        }
        throw new Error(`Unexpected ${request.method} ${request.path}`);
      },
    });

    await screen.findByText("Your vault is empty");
    await user.upload(
      screen.getByLabelText(/Choose file/i),
      new File(["big"], "big.pdf", { type: "application/pdf" }),
    );
    await user.click(screen.getByRole("button", { name: "Upload" }));

    expect(
      await screen.findByText("That upload is too large for the server to accept."),
    ).toBeTruthy();
  });

  it("deletes a document only after confirmation", async () => {
    const user = userEvent.setup();
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    const { calls } = renderVault({
      handler: (request) => {
        if (request.method === "GET" && request.path === "/documents") {
          return jsonResponse([
            makeDocument({ id: "doc-1", title: "First.pdf" }),
            makeDocument({ id: "doc-2", title: "Second.pdf" }),
          ]);
        }
        if (request.method === "DELETE" && request.path === "/documents/doc-1") {
          return noContent();
        }
        throw new Error(`Unexpected ${request.method} ${request.path}`);
      },
    });

    await screen.findByRole("link", { name: "First.pdf" });
    await user.click(screen.getByRole("button", { name: "Delete First.pdf" }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);

    confirm.mockReturnValue(true);
    await user.click(screen.getByRole("button", { name: "Delete First.pdf" }));

    await waitFor(() => expect(screen.queryByRole("link", { name: "First.pdf" })).toBeNull());
    expect(screen.getByRole("link", { name: "Second.pdf" })).toBeTruthy();
    expect(screen.getByText("1 document")).toBeTruthy();
    const deletion = calls.find((call) => call.method === "DELETE");
    expect(deletion?.path).toBe("/documents/doc-1");
    expect(deletion?.headers.get("X-Workspace-Id")).toBe("ws-personal");
  });

  it("hides upload and delete controls for viewers", async () => {
    const document: DocumentItem = makeDocument({ title: "Read only.pdf" });
    const { calls } = renderVault({
      workspaces: [{ ...personalWorkspace, role: "viewer" }],
      handler: (request) => {
        if (request.method === "GET" && request.path === "/documents") {
          return jsonResponse([document]);
        }
        throw new Error(`Unexpected ${request.method} ${request.path}`);
      },
    });

    expect(await screen.findByRole("link", { name: "Read only.pdf" })).toBeTruthy();
    expect(
      screen.getByText(/You have view-only access in this workspace\./),
    ).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Add a document" })).toBeNull();
    expect(screen.queryByLabelText(/Choose file/i)).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete Read only.pdf" })).toBeNull();
    expect(getRequests(calls)).toHaveLength(1);
  });
});
