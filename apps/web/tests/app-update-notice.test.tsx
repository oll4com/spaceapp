import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppUpdateNotice, loadedEntry, servedEntry } from "../src/features/instance-badge/AppUpdateNotice.js";

const page = (entry: string) => `<!doctype html><html><head><script type="importmap">{"imports":{"/assets/index-stable00.js":"/assets/index-other000.js"}}</script><script type="module" crossorigin src="${entry}"></script></head><body></body></html>`;
const served = (entry: string) => vi.fn(async () => new Response(page(entry))) as unknown as typeof fetch;

describe("AppUpdateNotice", () => {
  afterEach(() => { cleanup(); document.head.querySelectorAll("script[data-test-entry]").forEach((node) => node.remove()); vi.useRealTimers(); });
  const loadEntry = (src: string) => { const script = document.createElement("script"); script.type = "module"; script.src = src; script.dataset.testEntry = "1"; document.head.append(script); };

  it("reads the loaded and the served entry script, and nothing under the dev server", async () => {
    expect(loadedEntry()).toBeNull();
    loadEntry("/assets/index-OLD111.js");
    expect(loadedEntry()).toBe("/assets/index-OLD111.js");
    await expect(servedEntry(served("/assets/index-NEW222.js"))).resolves.toBe("/assets/index-NEW222.js");
    await expect(servedEntry((async () => { throw new Error("offline"); }) as unknown as typeof fetch)).resolves.toBeNull();
  });

  it("offers a reload once the server serves another build (29/10: a tab kept the old Nous Settings after the promote)", async () => {
    vi.useFakeTimers();
    loadEntry("/assets/index-OLD111.js");
    const same = served("/assets/index-OLD111.js");
    const { rerender } = render(<AppUpdateNotice fetcher={same} />);
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await vi.advanceTimersByTimeAsync(0); });
    expect(same).toHaveBeenCalledWith("/", expect.objectContaining({ cache: "no-store" }));
    expect(screen.queryByRole("status")).toBeNull();
    const fresh = served("/assets/index-NEW222.js");
    rerender(<AppUpdateNotice fetcher={fresh} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60_000); });
    expect(screen.getByRole("status").textContent).toContain("SpaceApp was updated. Reload to use the new version.");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("reload only for a changed file the tab runs (PROBLEMS Π5)", async () => {
  const { chunkName, loadedAssets, loadedAssetsChanged } = await import("../src/features/instance-badge/chunk-fingerprint.js");
  const fingerprints = (builds: Record<string, Record<string, string>>) => vi.fn(async (url: string) => {
    const files = builds[url];
    return files ? new Response(JSON.stringify({ files })) : new Response("missing", { status: 404 });
  }) as unknown as typeof fetch;
  const old = { "assets/index-OLD11111.js": "e1", "assets/App-AAAAAAAA.js": "a1", "assets/Graph-GGGGGGGG.js": "g1", "assets/App-CCCCCCCC.css": "c1" };

  it("names a file without its hash", () => {
    expect(chunkName("assets/vendor-react-Ab_d-234.js")).toBe("assets/vendor-react.js");
    expect(chunkName("assets/App-CCCCCCCC.css")).toBe("assets/App.css");
  });

  it("stays quiet when only a lazy file the tab has not loaded changed, and asks when a loaded one did", async () => {
    const fresh = { "assets/index-NEW22222.js": "e1", "assets/App-BBBBBBBB.js": "a1", "assets/Graph-HHHHHHHH.js": "g2", "assets/App-DDDDDDDD.css": "c1" };
    const fetcher = fingerprints({ "/assets/fingerprints-index-OLD11111.json": old, "/assets/fingerprints-index-NEW22222.json": fresh });
    const running = ["assets/index-OLD11111.js", "assets/App-AAAAAAAA.js", "assets/App-CCCCCCCC.css"];
    await expect(loadedAssetsChanged("/assets/index-OLD11111.js", "/assets/index-NEW22222.js", running, fetcher)).resolves.toBe(false);
    await expect(loadedAssetsChanged("/assets/index-OLD11111.js", "/assets/index-NEW22222.js", [...running, "assets/Graph-GGGGGGGG.js"], fetcher)).resolves.toBe(true);
  });

  it("asks when it cannot tell: no fingerprints for a build, or a file they do not name", async () => {
    const fetcher = fingerprints({ "/assets/fingerprints-index-OLD11111.json": old });
    await expect(loadedAssetsChanged("/assets/index-OLD11111.js", "/assets/index-NEW22222.js", ["assets/App-AAAAAAAA.js"], fetcher)).resolves.toBe(true);
    const both = fingerprints({ "/assets/fingerprints-index-OLD11111.json": old, "/assets/fingerprints-index-NEW22222.json": old });
    await expect(loadedAssetsChanged("/assets/index-OLD11111.js", "/assets/index-NEW22222.js", ["assets/Other-ZZZZZZZZ.js"], both)).resolves.toBe(true);
  });

  it("reads the tab's own scripts and styles only", () => {
    const nodes = [Object.assign(document.createElement("link"), { rel: "modulepreload", href: "/assets/App-AAAAAAAA.js" }),
      Object.assign(document.createElement("script"), { src: "https://cdn.example.invalid/assets/x-12345678.js" })];
    nodes.forEach((node) => document.head.append(node));
    try {
      expect(loadedAssets()).toContain("assets/App-AAAAAAAA.js");
      expect(loadedAssets()).not.toContain("assets/x-12345678.js");
    } finally { nodes.forEach((node) => node.remove()); }
  });
});
