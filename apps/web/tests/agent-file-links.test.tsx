import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Terminal, type ILink, type ILinkProvider } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Artifact } from "@space/contracts";
import { ChatMarkdown } from "../src/features/agent-pane/ChatMarkdown.js";
import {
  AgentFileLinkLayer,
  AgentFileLinkStore,
  AgentFileMentions,
  FileMentionText,
  findAgentFileNames,
  indexAgentFiles,
  lineAgentFiles
} from "../src/features/terminal-pane/AgentFileLinks.js";
import { liveRuntime } from "../src/live/live-runtime.js";
import { installSpaceRuntime } from "../src/runtime/SpaceRuntime.js";

function agentFile(id: string, name: string, input: Partial<Artifact> = {}): Artifact {
  return {
    id,
    roomId: "room:links",
    paneId: "pane:codex",
    turnId: null,
    workflowId: null,
    kind: "EXPORT",
    mimeType: "text/markdown",
    storageUri: `space-artifact://agent-files/${id}`,
    sha256: "a".repeat(64),
    byteSize: 64,
    metadata: { source: "AGENT_OUTPUT", originalFilename: name, runtimeId: "cli:claude", previewKind: "TEXT" },
    expiresAt: null,
    pinnedAt: null,
    deletedAt: null,
    createdAt: "2026-10-21T08:00:00.000Z",
    ...input
  };
}

function write(terminal: Terminal, text: string) {
  return new Promise<void>((resolve) => terminal.write(text, resolve));
}

const emails = agentFile("artifact:emails", "13A-first-5-design-partner-emails.md");

beforeEach(() => installSpaceRuntime(liveRuntime));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Agent Files links in CLI output", () => {
  it("finds whole Agent Files names only", () => {
    const index = indexAgentFiles([
      emails,
      agentFile("artifact:plan-old", "My Plan.pdf", { createdAt: "2026-10-20T08:00:00.000Z" }),
      agentFile("artifact:plan-new", "My Plan.pdf"),
      agentFile("artifact:short", "Plan.pdf"),
      agentFile("artifact:deleted", "gone.md", { deletedAt: "2026-10-21T09:00:00.000Z" }),
      agentFile("artifact:upload", "input.txt", { storageUri: "space-artifact://cli-uploads/input.txt" })
    ]);
    const hits = (text: string) => findAgentFileNames(text, index).map(({ start, end, artifact }) => [text.slice(start, end), artifact.id]);

    expect(hits("φάκελος «Documents/SpaceApp Revenue Plan», αρχείο 13A-first-5-design-partner-emails.md. Είναι"))
      .toEqual([["13A-first-5-design-partner-emails.md", "artifact:emails"]]);
    expect(hits("see `My Plan.pdf` and (Plan.pdf)")).toEqual([["My Plan.pdf", "artifact:plan-new"], ["Plan.pdf", "artifact:short"]]);
    expect(hits("x13A-first-5-design-partner-emails.md v2.Plan.pdf Plan.pdf.bak Plan.pdfx gone.md input.txt")).toEqual([]);
  });

  it("maps a name to its cells after wide characters", async () => {
    const terminal = new Terminal({ cols: 60, rows: 4, allowProposedApi: true });
    await write(terminal, "漢字 ✓ αρχείο 13A-first-5-design-partner-emails.md.");
    const [hit] = lineAgentFiles(terminal.buffer.active.getLine(0)!, terminal.cols, indexAgentFiles([emails]));
    expect(hit).toMatchObject({ startCol: 14, endCol: 50, artifact: emails });
    terminal.dispose();
  });

  it("links a name the agent prints and opens its preview on click", async () => {
    const list = vi.spyOn(liveRuntime.api, "artifacts").mockResolvedValue({
      data: [emails],
      pagination: { page: 1, pageSize: 100, totalItems: 1, totalPages: 1 }
    });
    const terminal = new Terminal({ cols: 80, rows: 4, allowProposedApi: true });
    const register = vi.spyOn(terminal, "registerLinkProvider");
    const store = new AgentFileLinkStore();
    terminal.loadAddon(store.addon());
    const provider = register.mock.calls[0]![0] as ILinkProvider;
    await write(terminal, "Τα 5 email: αρχείο 13A-first-5-design-partner-emails.md.");
    const links = () => new Promise<ILink[] | undefined>((resolve) => provider.provideLinks(1, resolve));

    // The first look reads the list; the name links once it is known.
    await links();
    await waitFor(async () => expect(await links()).toHaveLength(1));
    const [link] = (await links())!;
    expect(link!.range).toEqual({ start: { x: 20, y: 1 }, end: { x: 55, y: 1 } });
    link!.activate(new MouseEvent("click"), link!.text);
    expect(store.snapshot().open).toBe(emails);
    expect(list).toHaveBeenCalledTimes(1);
    terminal.dispose();
  });

  it("shows the Agent Files preview over the pane and keeps its keys away from the CLI", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe("/api/artifacts/artifact%3Aemails/preview");
      return { ok: true, status: 200, text: async () => "1. FULLSTACKS" };
    }));
    const store = new AgentFileLinkStore();
    const paneKeys = vi.fn();
    render(
      <div onKeyDown={paneKeys}>
        <AgentFileLinkLayer store={store} themeAttributes={() => ({ "data-ui-theme": "modern" })} />
      </div>
    );
    expect(screen.queryByRole("dialog")).toBeNull();

    act(() => store.open(emails));
    const dialog = await screen.findByRole("dialog", { name: "Preview 13A-first-5-design-partner-emails.md" });
    expect(dialog.parentElement?.className).toBe("dock-kit-scope");
    expect(dialog.parentElement?.dataset.uiTheme).toBe("modern");
    expect(await screen.findByText("1. FULLSTACKS")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download 13A-first-5-design-partner-emails.md" })).toBeTruthy();

    fireEvent.keyDown(screen.getByRole("button", { name: "Close Agent File preview" }), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(store.snapshot().open).toBeNull();
    expect(paneKeys).not.toHaveBeenCalled();
  });

  it("links Agent Files names in chat text inside AgentFileMentions and opens the preview there", async () => {
    vi.spyOn(liveRuntime.api, "artifacts").mockResolvedValue({
      data: [emails],
      pagination: { page: 1, pageSize: 100, totalItems: 1, totalPages: 1 }
    });
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, text: async () => "1. FULLSTACKS" })));
    const text = "See Agent Files › Documents › 13A-first-5-design-partner-emails.md (draft), then `13A-first-5-design-partner-emails.md`.";
    const outerKeys = vi.fn();
    const { container } = render(
      <div onKeyDown={outerKeys}>
        <AgentFileMentions><ChatMarkdown content={text} /></AgentFileMentions>
        <ChatMarkdown content={text} />
      </div>
    );

    await waitFor(() => expect(screen.getAllByRole("link", { name: "13A-first-5-design-partner-emails.md" })).toHaveLength(2));
    const [plain, code] = screen.getAllByRole("link", { name: "13A-first-5-design-partner-emails.md" });
    expect(plain!.getAttribute("href")).toBe("/api/artifacts/artifact%3Aemails/download");
    expect(code!.querySelector("code")).toBeTruthy();
    // Outside the provider the same text stays plain.
    expect(container.querySelectorAll(".chat-markdown")[1]!.querySelector("a")).toBeNull();

    fireEvent.click(plain!);
    expect(await screen.findByRole("dialog", { name: "Preview 13A-first-5-design-partner-emails.md" })).toBeTruthy();
    expect(await screen.findByText("1. FULLSTACKS")).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("button", { name: "Close Agent File preview" }), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(outerKeys).not.toHaveBeenCalled();
  });

  it("opens Agent File ids and workspace paths from chat and plain text, filing a path on the click (nous_msg:8e7e6c25)", async () => {
    const axis = agentFile("artifact:eunVA-x5EHIv", "20261104-pivot-global-logic-test.md");
    const wim = agentFile("artifact:JZccRnN6BZ5K", "20261104-qnc-northwind.md");
    vi.spyOn(liveRuntime.api, "artifacts").mockResolvedValue({ data: [emails, axis], pagination: { page: 1, pageSize: 100, totalItems: 2, totalPages: 1 } });
    const filed = vi.spyOn(liveRuntime.api, "workspaceAgentFile").mockResolvedValue({ artifact: wim });
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, text: async () => "# Prep" })));
    const notes = "Προετοιμασία: nous/job/interview-prep/20261104-qnc-northwind.md, earlier artifact:eunVA-x5EHIv.";
    render(<AgentFileMentions><p data-testid="notes"><FileMentionText text={notes} /></p><ChatMarkdown content={`Prep in \`nous/job/interview-prep/20261104-qnc-northwind.md\``} /></AgentFileMentions>);

    const path = screen.getAllByRole("link", { name: "nous/job/interview-prep/20261104-qnc-northwind.md" });
    expect(path).toHaveLength(2);
    expect(path[0]!.getAttribute("href")).toBe("/api/nous/files/agent-file?path=nous%2Fjob%2Finterview-prep%2F20261104-qnc-northwind.md");
    expect(screen.getByTestId("notes").textContent).toContain("Προετοιμασία: ");
    fireEvent.click(path[1]!);
    expect(await screen.findByRole("dialog", { name: "Preview 20261104-qnc-northwind.md" })).toBeTruthy();
    expect(filed).toHaveBeenCalledWith("nous/job/interview-prep/20261104-qnc-northwind.md");
    fireEvent.keyDown(screen.getByRole("button", { name: "Close Agent File preview" }), { key: "Escape" });

    fireEvent.click(screen.getByRole("link", { name: "artifact:eunVA-x5EHIv" }));
    expect(await screen.findByRole("dialog", { name: "Preview 20261104-pivot-global-logic-test.md" })).toBeTruthy();
    expect(filed).toHaveBeenCalledTimes(1);
  });

  it("opens an App Studio (web) preview id by its /file route, never the Agent Files-only download (12/11: 404 from a notification)", async () => {
    vi.spyOn(liveRuntime.api, "artifacts").mockResolvedValue({ data: [emails], pagination: { page: 1, pageSize: 100, totalItems: 1, totalPages: 1 } });
    const fetched = vi.fn(async (input: RequestInfo | URL) => ({ ok: String(input).includes("WpmgHSSP86Qw"), status: String(input).includes("WpmgHSSP86Qw") ? 200 : 404 }));
    vi.stubGlobal("fetch", fetched);
    const opened = vi.spyOn(window, "open").mockReturnValue(null);
    render(<AgentFileMentions><FileMentionText text={'"Home" → artifact:WpmgHSSP86Qw (web), artifact:goneGoneGone (web)'} /></AgentFileMentions>);

    fireEvent.click(screen.getByRole("link", { name: "artifact:WpmgHSSP86Qw" }));
    await waitFor(() => expect(opened).toHaveBeenCalledWith("/api/artifacts/artifact%3AWpmgHSSP86Qw/file", "_blank", "noopener"));
    expect(fetched).toHaveBeenCalledWith("/api/artifacts/artifact%3AWpmgHSSP86Qw/file", { method: "HEAD" });

    fireEvent.click(screen.getByRole("link", { name: "artifact:goneGoneGone" }));
    expect((await screen.findByRole("alert")).textContent).toBe("The file could not be opened.");
    expect(opened).toHaveBeenCalledTimes(1);
    expect(opened.mock.calls.flat().join(" ")).not.toContain("/download");
  });

  it("names why a file could not be opened", async () => {
    vi.spyOn(liveRuntime.api, "workspaceAgentFile").mockRejectedValue(new Error("No file or folder nous/x.md under the agent workspace."));
    render(<AgentFileMentions><FileMentionText text="See nous/x.md" /></AgentFileMentions>);
    fireEvent.click(screen.getByRole("link", { name: "nous/x.md" }));
    expect((await screen.findByRole("alert")).textContent).toContain("No file or folder nous/x.md");
  });

  // Last in the file: it moves the shared index's clock forward.
  it("re-reads only the newest page of the list while it is unchanged (18 requests a minute before, 22/11)", async () => {
    const start = Date.now() + 600_000;
    const now = vi.spyOn(Date, "now").mockReturnValue(start);
    const older = agentFile("artifact:older", "older-report.md");
    const list = vi.spyOn(liveRuntime.api, "artifacts").mockImplementation(async (query) => ({
      data: [query?.page === 2 ? older : emails],
      pagination: { page: query?.page ?? 1, pageSize: 100, totalItems: 2, totalPages: 2 }
    }));
    const terminal = new Terminal({ cols: 80, rows: 4, allowProposedApi: true });
    const register = vi.spyOn(terminal, "registerLinkProvider");
    terminal.loadAddon(new AgentFileLinkStore().addon());
    const provider = register.mock.calls[0]![0] as ILinkProvider;
    await write(terminal, "older-report.md");
    const links = () => new Promise<ILink[] | undefined>((resolve) => provider.provideLinks(1, resolve));

    await links();
    await waitFor(async () => expect(await links()).toHaveLength(1));
    expect(list).toHaveBeenCalledTimes(2);
    for (const minute of [1, 2]) {
      now.mockReturnValue(start + minute * 61_000);
      await links();
      await waitFor(() => expect(list).toHaveBeenCalledTimes(2 + minute));
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(list.mock.calls.filter(([query]) => query?.page === 2)).toHaveLength(1);
    expect(await links()).toHaveLength(1);
    terminal.dispose();
  });
});
