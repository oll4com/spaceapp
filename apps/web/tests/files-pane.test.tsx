import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { installSpaceRuntime, SpaceApiError } from "../src/runtime/SpaceRuntime.js";
import { liveRuntime } from "../src/live/live-runtime.js";
import { FilesPane } from "../src/features/files-pane/FilesPane.js";
import { noteServerModules } from "../src/features/pane-visibility/server-modules.js";
import { CreateModal, DeleteModal, RenameModal } from "../src/features/files-pane/FileOperationsModals.js";
import { FilePermissionsModal } from "../src/features/files-pane/FilePermissionsModal.js";
import { FileListView } from "../src/features/files-pane/FileListView.js";
import { FileManagerToolbar } from "../src/features/files-pane/FileManagerToolbar.js";

installSpaceRuntime(liveRuntime);

// Mock ResizeObserver
global.ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};

describe("FilesPane Component", () => {
  it("starts mobile with the sidebar closed without changing desktop preference", async () => {
    localStorage.setItem("space_fm_sidebar", "true");
    vi.spyOn(liveRuntime.api, "me").mockResolvedValue({ user: { id: "user:1", role: "ADMIN" } } as never);
    vi.spyOn(liveRuntime.api, "filesList").mockResolvedValue({ currentPath: "/opt/spaceapp", parentPath: null, canGoUp: false, workspaceRoot: "/opt/spaceapp", entries: [] } as never);
    render(<FilesPane mobile />);
    expect(await screen.findByRole("button", { name: "Show sidebar" })).toBeTruthy();
    expect(localStorage.getItem("space_fm_sidebar")).toBe("true");
  });
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("renders without crashing with minimal props", async () => {
    vi.spyOn(liveRuntime.api, "me").mockResolvedValue({ user: { id: "user:1", role: "ADMIN" } } as never);
    vi.spyOn(liveRuntime.api, "filesList").mockResolvedValue({
      currentPath: "/opt/spaceapp",
      parentPath: "/",
      canGoUp: true,
      workspaceRoot: "/opt/spaceapp",
      entries: [
        {
          name: "test-dir",
          path: "/opt/spaceapp/test-dir",
          isDirectory: true,
          size: 4096,
          mtime: "2026-09-21T12:00:00.000Z",
          birthtime: "2026-09-21T12:00:00.000Z",
          permissions: "rwxr-xr-x",
          owner: "space",
          group: "space"
        },
        {
          name: "test-file.txt",
          path: "/opt/spaceapp/test-file.txt",
          isDirectory: false,
          size: 1024,
          mtime: "2026-09-21T12:00:00.000Z",
          birthtime: "2026-09-21T12:00:00.000Z",
          permissions: "rw-r--r--",
          owner: "space",
          group: "space",
          mimeType: "text/plain"
        }
      ]
    } as never);

    const { container } = render(
      <FilesPane
        pane={{
          id: "pane:test",
          roomId: "room:test",
          title: "Files 5",
          mode: "FILES",
          status: "OPEN",
          columnSpan: 1,
          isMaximized: false,
          isMinimized: false,
          isClosed: false,
          paneOrder: 0,
          reasoningEffort: "medium",
          titleSource: "auto",
          split: { size: null, parentId: null, direction: null },
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        } as never}
      />
    );

    expect(container).toBeDefined();
    await waitFor(() => {
      expect(screen.getByText("test-file.txt")).toBeDefined();
      expect(screen.getAllByText("test-dir").length).toBeGreaterThanOrEqual(1);
    });
  });

  it("renders a huge folder in pages of 500 rows", async () => {
    vi.spyOn(liveRuntime.api, "me").mockResolvedValue({ user: { id: "user:1", role: "ADMIN" } } as never);
    const entries = Array.from({ length: 1200 }, (_, i) => ({
      name: `f${i}.txt`, path: `/opt/spaceapp/big/f${i}.txt`, isDirectory: false, size: 1,
      mtime: "2026-09-21T12:00:00.000Z", permissions: "rw-r--r--", octalPermissions: "644", mimeType: "text/plain"
    }));
    vi.spyOn(liveRuntime.api, "filesList").mockResolvedValue({ currentPath: "/opt/spaceapp/big", parentPath: null, canGoUp: false, workspaceRoot: "/opt/spaceapp", entries } as never);
    const { container } = render(<FilesPane pane={{ id: "pane:big", roomId: "room:test", title: "Files", mode: "FILES" } as never} />);
    const rows = () => container.querySelectorAll("tr[data-file-entry-path]").length;
    await waitFor(() => expect(rows()).toBe(500), { timeout: 20_000 });
    const more = () => container.querySelector("tbody td[colspan] button") as HTMLButtonElement;
    expect(more().textContent).toBe("Show 500 more (700 hidden, search to filter)");
    act(() => more().click());
    // 500 more jsdom table rows took over the 5 s default on a loaded hz run (30/11).
    await waitFor(() => expect(rows()).toBe(1000), { timeout: 20_000 });
    expect(more().textContent).toBe("Show 200 more (200 hidden, search to filter)");
  }, 60_000);

  it("roots the folder tree at the room's folder when it is outside the install (rc11: secrets and var in the tree)", async () => {
    vi.spyOn(liveRuntime.api, "me").mockResolvedValue({ user: { id: "user:1", role: "ADMIN" } } as never);
    const list = vi.spyOn(liveRuntime.api, "filesList").mockImplementation(async ({ path = "" } = {}) =>
      ({ currentPath: path, parentPath: "/", canGoUp: true, workspaceRoot: "/opt/spaceapp", entries: [] }) as never);
    render(<FilesPane projectPath="/workspaces/room-1" />);
    await waitFor(() => expect(screen.getByText("Workspace").closest("[data-tree-path]")?.getAttribute("data-tree-path")).toBe("/workspaces/room-1"));
    expect(screen.queryByText("Packages")).toBeNull();
    expect(list.mock.calls.every(([input]) => input?.path === "/workspaces/room-1")).toBe(true);
  });

  it("stays in the room's folder when a public install's room without a project is opened from its title or the rooms list", async () => {
    noteServerModules({ publicInstall: true, installRoot: "/data/com.spaceapp.native" });
    try {
      vi.spyOn(liveRuntime.api, "me").mockResolvedValue({ user: { id: "user:1", role: "ADMIN" } } as never);
      const list = vi.spyOn(liveRuntime.api, "filesList").mockImplementation(async ({ path = "" } = {}) =>
        ({ currentPath: path, parentPath: "/", canGoUp: true, workspaceRoot: "/opt/spaceapp", entries: [] }) as never);
      render(<FilesPane projectPath="/workspaces/room-1" />);
      await waitFor(() => expect(list).toHaveBeenCalled());
      for (const path of ["/data/com.spaceapp.native", "/opt/spaceapp", "/Users/me/alpha"]) {
        await act(async () => { window.dispatchEvent(new CustomEvent("space:files:navigate", { detail: { path } })); });
      }
      expect(list.mock.calls.slice(-3).map(([input]) => input?.path)).toEqual(["/workspaces/room-1", "/workspaces/room-1", "/Users/me/alpha"]);
    } finally {
      noteServerModules({ publicInstall: false });
    }
  });

  it("handles empty entries safely", async () => {
    vi.spyOn(liveRuntime.api, "me").mockResolvedValue({ user: { id: "user:1", role: "ADMIN" } } as never);
    vi.spyOn(liveRuntime.api, "filesList").mockResolvedValue({
      currentPath: "/opt/spaceapp",
      parentPath: null,
      canGoUp: false,
      workspaceRoot: "/opt/spaceapp",
      entries: []
    } as never);

    render(
      <FilesPane
        pane={{
          id: "pane:test-empty",
          roomId: "room:test",
          title: "Files 5",
          mode: "FILES"
        } as never}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("This folder is empty")).toBeDefined();
    });
  });

  it("handles undefined entries gracefully", async () => {
    vi.spyOn(liveRuntime.api, "me").mockResolvedValue({ user: { id: "user:1", role: "ADMIN" } } as never);
    vi.spyOn(liveRuntime.api, "filesList").mockResolvedValue({
      currentPath: "/opt/spaceapp",
      parentPath: null,
      canGoUp: false,
      workspaceRoot: "/opt/spaceapp",
      entries: undefined as never
    } as never);

    render(
      <FilesPane
        pane={{
          id: "pane:test-undefined",
          roomId: "room:test",
          title: "Files 5",
          mode: "FILES"
        } as never}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("This folder is empty")).toBeDefined();
    });
  });

  it("handles api failure gracefully without crashing the view", async () => {
    vi.spyOn(liveRuntime.api, "me").mockRejectedValue(new Error("Network failure"));
    vi.spyOn(liveRuntime.api, "filesList").mockRejectedValue(new Error("Disk error"));

    render(
      <FilesPane
        pane={{
          id: "pane:test-error",
          roomId: "room:test",
          title: "Files 5",
          mode: "FILES"
        } as never}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Disk error")).toBeDefined();
    });
  });

  it("verifies action buttons render with type=button and fm-action-btn class", async () => {
    vi.spyOn(liveRuntime.api, "me").mockResolvedValue({ user: { id: "user:1", role: "USER" } } as never);
    vi.spyOn(liveRuntime.api, "filesList").mockResolvedValue({
      currentPath: "/opt/spaceapp",
      parentPath: "/",
      canGoUp: true,
      workspaceRoot: "/opt/spaceapp",
      entries: [
        {
          name: "example.txt",
          path: "/opt/spaceapp/example.txt",
          isDirectory: false,
          size: 100,
          mtime: "2026-09-21T12:00:00.000Z",
          permissions: "rw-r--r--",
          mimeType: "text/plain"
        }
      ]
    } as never);

    const { container } = render(
      <FilesPane
        pane={{
          id: "pane:test-actions",
          roomId: "room:test",
          title: "Files 11",
          mode: "FILES"
        } as never}
      />
    );

    await waitFor(() => {
      const actionBtns = container.querySelectorAll(".fm-actions-cell button.fm-action-btn");
      expect(actionBtns.length).toBeGreaterThanOrEqual(2); // Preview and Download
      actionBtns.forEach((btn) => {
        expect(btn.getAttribute("type")).toBe("button");
      });
    });
  });

  it("ensures files-pane.css contains transparent background for action buttons and responsive rules for disk storage", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const cssPath = resolve(__dirname, "../src/features/files-pane/files-pane.css");
    const cssContent = readFileSync(cssPath, "utf-8");

    // Action buttons must have transparent background without separate color
    expect(cssContent).toContain(".fm-action-btn");
    expect(cssContent).toContain("background: transparent !important");
    expect(cssContent).toContain("border: none !important");

    // Disk storage must have rules to hide on small screens / compact viewports
    expect(cssContent).toContain(".fm-sidebar-scroll-area");
    expect(cssContent).toContain(".fm-sidebar.is-compact .fm-sidebar-disk-section");
    expect(cssContent).toContain("@media (max-width: 767px), (max-height: 600px)");
    expect(cssContent).toContain("@container filespane (max-width: 768px)");
  });
  describe("FS-004 Admin mode indicator", () => {
    const listing = (currentPath: string) => ({ currentPath, parentPath: null, canGoUp: false, workspaceRoot: "/opt/spaceapp", entries: [] });
    const modeSwitch = () => screen.getByRole("button", { name: /^(User|Admin) mode$/ });
    const writeButtons = () => screen.queryAllByText(/^(\+ File|\+ Folder|Upload)$/);

    it("defaults to User mode with write buttons hidden", async () => {
      vi.spyOn(liveRuntime.api, "me").mockResolvedValue({ user: { id: "user:1", role: "ADMIN" } } as never);
      vi.spyOn(liveRuntime.api, "filesList").mockResolvedValue(listing("/opt/spaceapp") as never);
      render(<FilesPane pane={{ id: "pane:fs1", roomId: "room:test", title: "Files", mode: "FILES" } as never} />);
      await waitFor(() => expect(modeSwitch().getAttribute("aria-label")).toBe("User mode"));
      expect(modeSwitch().getAttribute("aria-pressed")).toBe("false");
      expect(writeButtons()).toHaveLength(0);
    });

    it("never escalates a USER to Admin mode on toggle, navigate or a failed listing", async () => {
      vi.spyOn(liveRuntime.api, "me").mockResolvedValue({ user: { id: "user:2", role: "USER" } } as never);
      const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => undefined);
      const list = vi.spyOn(liveRuntime.api, "filesList").mockImplementation(async (input) => {
        if (input?.path?.startsWith("/opt/spaceapp")) return listing("/opt/spaceapp") as never;
        throw new SpaceApiError("Path outside workspace", { status: 403 });
      });
      render(<FilesPane pane={{ id: "pane:fs2", roomId: "room:test", title: "Files", mode: "FILES" } as never} />);
      await waitFor(() => expect(list).toHaveBeenCalled());
      await act(async () => { await Promise.resolve(); });
      act(() => modeSwitch().click());
      expect(alertSpy).toHaveBeenCalled();
      act(() => { window.dispatchEvent(new CustomEvent("space:files:navigate", { detail: { path: "/etc" } })); });
      await waitFor(() => expect(list.mock.calls.some(([input]) => input?.path === "/etc")).toBe(true));
      await waitFor(() => expect(list.mock.calls.at(-1)?.[0]?.path).toBe("/opt/spaceapp"));
      expect(list.mock.calls.every(([input]) => input?.mode !== "admin")).toBe(true);
      expect(modeSwitch().getAttribute("aria-pressed")).toBe("false");
      expect(writeButtons()).toHaveLength(0);
    });

    it("shows Admin mode and write buttons when an ADMIN opts in", async () => {
      vi.spyOn(liveRuntime.api, "me").mockResolvedValue({ user: { id: "user:1", role: "ADMIN" } } as never);
      vi.spyOn(liveRuntime.api, "filesList").mockResolvedValue(listing("/opt/spaceapp") as never);
      render(<FilesPane pane={{ id: "pane:fs3", roomId: "room:test", title: "Files", mode: "FILES" } as never} />);
      await waitFor(() => expect(modeSwitch().getAttribute("title")).toContain("Click to unlock Admin mode"));
      act(() => modeSwitch().click());
      await waitFor(() => expect(modeSwitch().getAttribute("aria-label")).toBe("Admin mode"));
      expect(modeSwitch().getAttribute("aria-pressed")).toBe("true");
      expect(writeButtons()).toHaveLength(3);
    });

    it("reverts to User mode and shows the notice when the server answers HOST_MODE_DISABLED", async () => {
      localStorage.setItem("space.fileManager.mode", "admin");
      vi.spyOn(liveRuntime.api, "me").mockResolvedValue({ user: { id: "user:1", role: "ADMIN" } } as never);
      const disabled = "Admin Mode filesystem access is disabled on this server.";
      vi.spyOn(liveRuntime.api, "filesList").mockImplementation(async (input) => {
        if (input?.mode === "admin") throw new SpaceApiError(disabled, { code: "HOST_MODE_DISABLED", status: 403 });
        return listing("/opt/spaceapp") as never;
      });
      render(<FilesPane pane={{ id: "pane:fs4", roomId: "room:test", title: "Files", mode: "FILES" } as never} />);
      expect(await screen.findByRole("status")).toHaveProperty("textContent", disabled);
      await waitFor(() => expect(modeSwitch().getAttribute("aria-pressed")).toBe("false"));
      expect(writeButtons()).toHaveLength(0);
      expect(localStorage.getItem("space.fileManager.mode")).toBe("user");
      expect(modeSwitch().getAttribute("title")).toBe("User mode: View-only access.");
    });
  });
});

describe("Files modals accessibility", () => {
  const file = {
    name: "notes.txt",
    path: "/opt/spaceapp/notes.txt",
    isDirectory: false,
    octalPermissions: "644"
  } as never;
  const noop = () => {};

  // Each row: the title the dialog should be named by, and how to render that modal.
  const modals: Array<[string, (onClose: () => void) => ReactElement]> = [
    ["Create New Folder", (onClose) => <CreateModal type="directory" currentPath="/opt/spaceapp" onClose={onClose} onSubmit={noop} />],
    ["Rename File", (onClose) => <RenameModal entry={file} onClose={onClose} onSubmit={noop} />],
    ["Confirm Deletion", (onClose) => <DeleteModal entry={file} onClose={onClose} onConfirm={noop} />],
    ["File Permissions (chmod)", (onClose) => <FilePermissionsModal entry={file} mode="admin" onClose={onClose} onSuccess={noop} />]
  ];

  it.each(modals)("%s is a named modal dialog with a Close button", (title, renderModal) => {
    const onClose = vi.fn();
    render(renderModal(onClose));

    const dialog = screen.getByRole("dialog", { name: title });
    expect(dialog.getAttribute("aria-modal")).toBe("true");

    const closeButton = within(dialog).getByRole("button", { name: "Close" });
    expect(closeButton.getAttribute("type")).toBe("button");
    fireEvent.click(closeButton);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("names the Create and Rename inputs", () => {
    render(<CreateModal type="file" currentPath="/opt/spaceapp" onClose={noop} onSubmit={noop} />);
    expect(screen.getByRole("textbox", { name: "Name" })).toBeTruthy();
    render(<RenameModal entry={file} onClose={noop} onSubmit={noop} />);
    expect(screen.getAllByRole("textbox", { name: "Name" })).toHaveLength(2);
  });
});

describe("Files list keyboard and labels", () => {
  const noop = () => {};

  it.each(["table", "grid"] as const)("the %s parent entry is a named button that Enter and Space open", (viewMode) => {
    const onNavigateUp = vi.fn();
    render(<FileListView entries={[]} currentPath="/opt/spaceapp" canGoUp viewMode={viewMode} mode="user" onOpenEntry={noop} onEditEntry={noop} onPreviewEntry={noop} onRenameEntry={noop} onChmodEntry={noop} onDeleteEntry={noop} onDownloadEntry={noop} onFilesDropped={noop} onNavigateUp={onNavigateUp} />);
    const parent = screen.getByRole("button", { name: ".. (Parent Directory)" });
    expect(parent.tabIndex).toBe(0);
    fireEvent.keyDown(parent, { key: "Enter" });
    fireEvent.keyDown(parent, { key: " " });
    fireEvent.keyDown(parent, { key: "a" });
    expect(onNavigateUp).toHaveBeenCalledTimes(2);
  });

  it("a double-click on the list parent row goes up one folder, not three (public issue #421)", () => {
    const onNavigateUp = vi.fn();
    render(<FileListView entries={[]} currentPath="/opt/spaceapp" canGoUp viewMode="table" mode="user" onOpenEntry={noop} onEditEntry={noop} onPreviewEntry={noop} onRenameEntry={noop} onChmodEntry={noop} onDeleteEntry={noop} onDownloadEntry={noop} onFilesDropped={noop} onNavigateUp={onNavigateUp} />);
    const label = screen.getByText(".. (Parent Directory)");
    // a browser double-click fires click, click, dblclick
    fireEvent.click(label);
    fireEvent.click(label);
    fireEvent.dblClick(label);
    expect(onNavigateUp).toHaveBeenCalledTimes(1);
  });

  it.each([["C:\\Users\\me\\room", "\\"], ["/opt/spaceapp", "/"]])("renames a file in its own folder under %s", async (root, separator) => {
    localStorage.setItem("space.fileManager.mode", "admin");
    vi.spyOn(liveRuntime.api, "me").mockResolvedValue({ user: { id: "user:1", role: "ADMIN" } } as never);
    const oldPath = `${root}${separator}old.txt`;
    vi.spyOn(liveRuntime.api, "filesList").mockResolvedValue({ currentPath: root, parentPath: null, canGoUp: false, workspaceRoot: root, entries: [{ name: "old.txt", path: oldPath, isDirectory: false, size: 1, mtime: "2026-12-23T12:00:00.000Z", birthtime: "2026-12-23T12:00:00.000Z", permissions: "rw-r--r--", owner: "space", group: "space" }] } as never);
    const rename = vi.spyOn(liveRuntime.api, "filesRename").mockResolvedValue({ ok: true } as never);
    render(<FilesPane />);
    fireEvent.click(await screen.findByTitle("Rename"));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "new.txt" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    expect(rename).toHaveBeenCalledWith({ oldPath, newPath: `${root}${separator}new.txt`, mode: "admin" });
  });

  it("shows a renamed folder in the folder tree at once, and never a hidden one", async () => {
    localStorage.setItem("space.fileManager.mode", "admin");
    vi.spyOn(liveRuntime.api, "me").mockResolvedValue({ user: { id: "user:1", role: "ADMIN" } } as never);
    const folder = (name: string) => ({ name, path: `/opt/spaceapp/${name}`, isDirectory: true, size: 1, mtime: "2026-12-23T12:00:00.000Z", birthtime: "2026-12-23T12:00:00.000Z", permissions: "rwxr-xr-x", owner: "space", group: "space" });
    let entries = [folder("before"), folder("kept")];
    vi.spyOn(liveRuntime.api, "filesList").mockImplementation(async () => ({ currentPath: "/opt/spaceapp", parentPath: null, canGoUp: false, workspaceRoot: "/opt/spaceapp", entries }) as never);
    vi.spyOn(liveRuntime.api, "filesRename").mockImplementation(async () => { entries = [folder(".hidden"), folder("after"), folder("kept")]; return { ok: true } as never; });
    const { container } = render(<FilesPane />);
    const tree = () => [...container.querySelectorAll("[data-tree-label]")].map((node) => node.getAttribute("data-tree-label")).filter((name) => /before|after|kept|hidden/.test(name!));
    await waitFor(() => expect(tree()).toEqual(["before", "kept"]));
    fireEvent.click(screen.getAllByTitle("Rename")[0]!);
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "after" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(tree()).toEqual(["after", "kept"]));
  });

  it("splits a Windows path into folders and offers no server folders", async () => {
    const root = "C:\\Users\\me\\rooms\\one";
    vi.spyOn(liveRuntime.api, "me").mockResolvedValue({ user: { id: "user:1", role: "ADMIN" } } as never);
    const list = vi.spyOn(liveRuntime.api, "filesList").mockResolvedValue({ currentPath: root, parentPath: null, canGoUp: false, workspaceRoot: root, entries: [] } as never);
    localStorage.setItem("space.fileManager.mode", "admin");
    render(<FilesPane pane={{ id: "pane:win", roomId: "room:win", title: "Files", type: "FILES", cwd: root } as never} />);
    fireEvent.click(await screen.findByRole("button", { name: "Users" }));
    await waitFor(() => expect(list).toHaveBeenCalledWith(expect.objectContaining({ path: "C:\\Users" })));
    expect(screen.queryByText("Config (/etc)")).toBeNull();
  });

  it("names the toolbar filter and path inputs", () => {
    render(<FileManagerToolbar currentPath="/opt/spaceapp" workspaceRoot="/opt/spaceapp" mode="user" isAdminCapable={false} onModeToggle={noop} onNavigate={noop} onRefresh={noop} onNewFile={noop} onNewFolder={noop} onUploadClick={noop} showHidden={false} onToggleHidden={noop} viewMode="table" onToggleViewMode={noop} searchQuery="" onSearchChange={noop} sidebarVisible onToggleSidebar={noop} />);
    expect(screen.getByRole("textbox", { name: "Filter files" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit Path (Ctrl+L)" }));
    expect(screen.getByRole("textbox", { name: "Folder path" })).toBeTruthy();
  });
});
