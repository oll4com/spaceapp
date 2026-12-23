import { afterEach, describe, expect, it, vi } from "vitest";
import { appDiagnosticsEventBatchMaxBytes, appDiagnosticsEventBatchSchema, type AppDiagnosticsEventBatch } from "@space/contracts";
import {
  createAppDiagnosticsCollector,
  templateAppDiagnosticsPath
} from "../src/app-diagnostics/app-diagnostics-collector.js";

const collectors: Array<{ stop(): void }> = [];

afterEach(() => {
  for (const collector of collectors.splice(0)) collector.stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
  window.history.replaceState({}, "", "/");
});

function createCollector(
  upload: (batch: AppDiagnosticsEventBatch, signal: AbortSignal, keepalive?: boolean) => Promise<void>,
  options: { maxRetryAttempts?: number; mutationFlushMs?: number } = {}
) {
  const collector = createAppDiagnosticsCollector({
    captureId: "app_debug_capture:collector0001",
    clientId: "app_debug_client:collector0001",
    upload,
    flushIntervalMs: 60_000,
    ...options
  });
  collectors.push(collector);
  return collector;
}

describe("app diagnostics collector", () => {
  it("uploads only strict technical metadata and never retains URL queries, typed values, or error messages", async () => {
    const batches: AppDiagnosticsEventBatch[] = [];
    const nativeFetch = vi.fn(async () => new Response(null, {
      status: 204,
      headers: { "x-request-id": "sk-proj_private-correlation" }
    }));
    window.fetch = nativeFetch as typeof window.fetch;
    const collector = createCollector(async (batch) => {
      batches.push(batch);
    });

    const input = document.createElement("input");
    input.value = "typed terminal token must never be captured";
    input.name = "clipboard-secret";
    document.body.append(input);
    input.dispatchEvent(new InputEvent("input", { bubbles: true, data: "secret characters" }));
    input.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
    await window.fetch("/api/rooms/room_1234567890?token=do-not-record", {
      method: "GET",
      body: undefined
    });
    window.dispatchEvent(new ErrorEvent("error", {
      error: Object.assign(new Error("private chat body"), {
        stack: "Error: private chat body\n    at render (https://space.test/assets/app.js?token=private:12:4)"
      }),
      message: "private chat body",
      filename: "https://space.test/assets/password/app.js?token=private",
      lineno: 12,
      colno: 4
    }));

    await collector.flushNow();

    expect(batches).toHaveLength(1);
    const serialized = JSON.stringify(batches);
    expect(serialized).toContain("/api/rooms/:id");
    expect(serialized).not.toContain("typed terminal");
    expect(serialized).not.toContain("clipboard-secret");
    expect(serialized).not.toContain("secret characters");
    expect(serialized).not.toContain("private chat body");
    expect(serialized).not.toContain("private-correlation");
    expect(serialized).not.toContain("/password/");
    expect(serialized).not.toContain("token=");
    expect(serialized).not.toContain("do-not-record");
  });

  it("keeps route names intact while templating ids and sensitive names", () => {
    expect(templateAppDiagnosticsPath("/api/cli/client-events?ignored=true"))
      .toBe("/api/cli/client-events");
    // 30/11 capture: "/api/:id/threads" hid mail-copilot while "/api/rooms/room%3A183mZ0rTjQ_s/:id" kept the room id.
    expect(templateAppDiagnosticsPath("/api/mail-copilot/threads")).toBe("/api/mail-copilot/threads");
    expect(templateAppDiagnosticsPath("/api/rooms/room%3A183mZ0rTjQ_s/notifications"))
      .toBe("/api/rooms/:id/notifications");
    expect(templateAppDiagnosticsPath("/api/rooms/kVg9YS7eS8VU")).toBe("/api/rooms/:id");
    expect(templateAppDiagnosticsPath("/api/orders/1234")).toBe("/api/orders/:id");
    expect(templateAppDiagnosticsPath("/api/cli/sessions")).toBe("/api/cli/:id");
  });

  it("records only strict additive performance details dispatched while collecting", async () => {
    const batches: AppDiagnosticsEventBatch[] = [];
    const collector = createCollector(async (batch) => {
      batches.push(batch);
    });

    window.dispatchEvent(new CustomEvent("space:app-diagnostics-performance", {
      detail: {
        category: "PERFORMANCE",
        metric: "TERMINAL_GEOMETRY",
        roomId: "room:stress-one",
        paneId: "pane:stress-one",
        phase: "READY",
        width: 1280,
        height: 720,
        cols: 160,
        rows: 44,
        repaired: false
      }
    }));
    window.dispatchEvent(new CustomEvent("space:app-diagnostics-performance", {
      detail: {
        category: "PERFORMANCE",
        metric: "WARM_ROOM_CAPACITY",
        phase: "PRESSURE",
        safeCapacity: 2,
        hardCapacity: 3,
        warmRoomCount: 3,
        connectedPaneCount: 48,
        safePaneCapacity: 32,
        hardPaneCapacity: 48,
        estimatedRoomBytes: 268_435_456,
        usedBytes: 536_870_912,
        longTaskCount: 3,
        driftCount: 0
      }
    }));
    window.dispatchEvent(new CustomEvent("space:app-diagnostics-performance", {
      detail: {
        category: "PERFORMANCE",
        metric: "ROOM_PRESENTATION",
        roomId: "room:stress-one",
        phase: "COMPLETE",
        durationMs: 18.5,
        value: 12
      }
    }));
    window.dispatchEvent(new CustomEvent("space:app-diagnostics-performance", {
      detail: {
        category: "PERFORMANCE",
        metric: "TERMINAL_OUTPUT_PRESSURE",
        roomId: "room:stress-one",
        paneId: "pane:stress-one",
        phase: "PANE_LIMIT",
        bufferedBytes: 10,
        terminalText: "never collect this"
      }
    }));
    await collector.flushNow();

    const metrics = batches
      .flatMap((batch) => batch.events)
      .filter((event) => event.category === "PERFORMANCE");
    expect(metrics).toEqual([
      expect.objectContaining({
        metric: "TERMINAL_GEOMETRY",
        roomId: "room:stress-one",
        paneId: "pane:stress-one",
        phase: "READY",
        cols: 160,
        rows: 44
      }),
      expect.objectContaining({
        metric: "WARM_ROOM_CAPACITY",
        phase: "PRESSURE",
        safeCapacity: 2,
        hardCapacity: 3,
        warmRoomCount: 3,
        connectedPaneCount: 48
      }),
      expect.objectContaining({
        metric: "ROOM_PRESENTATION",
        roomId: "room:stress-one",
        phase: "COMPLETE",
        durationMs: 18.5,
        value: 12
      })
    ]);
    expect(JSON.stringify(batches)).not.toContain("never collect this");
  });

  it("recognizes real pane and warm-runtime identifiers in selection events", async () => {
    const batches: AppDiagnosticsEventBatch[] = [];
    const runtime = document.createElement("section");
    runtime.dataset.roomRuntimeId = "room:runtime-one";
    const pane = document.createElement("article");
    pane.dataset.spacePaneId = "pane:runtime-one";
    pane.dataset.spaceRoomId = "room:runtime-one";
    const button = document.createElement("button");
    pane.append(button);
    runtime.append(pane);
    document.body.append(runtime);
    const collector = createCollector(async (batch) => {
      batches.push(batch);
    });

    // 30/11 capture: no dock surface was ever recorded, and Settings looked for a class the dock no longer has.
    const dock = document.createElement("div");
    dock.className = "dock-cache-slot";
    dock.dataset.dockId = "room-agent";
    const sessionsDock = document.createElement("div");
    sessionsDock.className = "dock-cache-slot";
    sessionsDock.dataset.dockId = "agent-sessions";
    const settings = document.createElement("div");
    settings.className = "dock-panel agent-settings-dock";
    document.body.append(dock, sessionsDock, settings);

    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    runtime.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    dock.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    sessionsDock.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    settings.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await collector.flushNow();

    const selections = batches
      .flatMap((batch) => batch.events)
      .filter((event) => event.category === "SELECTION");
    expect(selections).toContainEqual(expect.objectContaining({
      surface: "PANE",
      roomId: "room:runtime-one",
      paneId: "pane:runtime-one"
    }));
    expect(selections).toContainEqual(expect.objectContaining({
      surface: "ROOM",
      roomId: "room:runtime-one"
    }));
    expect(selections.map((event) => event.surface).slice(-3)).toEqual(["ROOM_AGENT", "AGENT_SESSIONS", "SETTINGS"]);
  });

  it("sends the last events with a request that outlives the page", async () => {
    const upload = vi.fn<(batch: AppDiagnosticsEventBatch, signal: AbortSignal, keepalive?: boolean) => Promise<void>>(async () => undefined);
    createCollector(upload);

    window.dispatchEvent(new Event("pagehide"));
    await vi.waitFor(() => expect(upload).toHaveBeenCalledTimes(1));

    expect(upload.mock.calls[0]![2]).toBe(true);
    expect(upload.mock.calls[0]![0].events.at(-1)).toMatchObject({ category: "LIFECYCLE", event: "PAGE_HIDE" });
  });

  it("drops an event the contract refuses instead of throwing into the app's own request", () => {
    const collector = createCollector(async () => undefined);
    const before = collector.stats().lastSequence;

    expect(collector.record({ category: "NAVIGATION", event: "PUSH", pathTemplate: "blob-without-a-leading-slash" })).toBeNull();

    expect(collector.stats()).toMatchObject({ lastSequence: before, droppedEvents: 1 });
  });

  it("bounds its client buffer and drops a refused batch after the configured retry budget", async () => {
    const upload = vi.fn(async () => {
      throw Object.assign(new Error("refused"), { status: 422 });
    });
    const collector = createCollector(upload, { maxRetryAttempts: 2 });

    for (let index = 0; index < 1_100; index += 1) {
      collector.record({
        category: "LIFECYCLE",
        event: index % 2 === 0 ? "PAGE_SHOW" : "PAGE_HIDE"
      });
    }

    expect(collector.stats().bufferedEvents).toBeLessThanOrEqual(1_000);
    expect(collector.stats().droppedEvents).toBeGreaterThanOrEqual(100);

    await collector.flushNow();
    expect(collector.stats().bufferedEvents).toBeGreaterThan(0);
    await collector.flushNow();

    expect(upload).toHaveBeenCalledTimes(2);
    expect(collector.stats().droppedEvents).toBeGreaterThanOrEqual(300);
  });

  it("reports locally dropped events once after a successful batch", async () => {
    const batches: AppDiagnosticsEventBatch[] = [];
    const collector = createCollector(async (batch) => {
      batches.push(batch);
    });
    for (let index = 0; index < 1_100; index += 1) {
      collector.record({ category: "LIFECYCLE", event: "PAGE_SHOW" });
    }

    await collector.flushNow();
    expect(batches[0]!.droppedBeforeBatch).toBeGreaterThanOrEqual(100);
    expect(collector.stats().droppedEvents).toBe(0);

    await collector.flushNow();
    expect(batches[1]!.droppedBeforeBatch).toBe(0);
  });

  it("keeps a batch past the retry budget while the server is unreachable", async () => {
    const batches: AppDiagnosticsEventBatch[] = [];
    const collector = createCollector(async (batch) => {
      batches.push(batch);
      if (batches.length === 1) throw new TypeError("Failed to fetch");
      if (batches.length <= 3) throw Object.assign(new Error("restarting"), { status: 502 });
    }, { maxRetryAttempts: 2 });
    collector.record({ category: "LIFECYCLE", event: "PAGE_SHOW" });

    for (let attempt = 0; attempt < 4; attempt += 1) await collector.flushNow();

    expect(batches).toHaveLength(4);
    expect(batches[3]).toEqual(batches[0]);
    expect(collector.stats()).toMatchObject({ bufferedEvents: 0, droppedEvents: 0 });
  });

  it("reuses the exact pending batch ID and payload across a transient upload retry", async () => {
    const batches: AppDiagnosticsEventBatch[] = [];
    let attempt = 0;
    const collector = createCollector(async (batch) => {
      batches.push(batch);
      attempt += 1;
      if (attempt === 1) throw new TypeError("timeout after persistence");
    });
    collector.record({ category: "LIFECYCLE", event: "PAGE_SHOW" });

    await collector.flushNow();
    expect(collector.stats().bufferedEvents).toBeGreaterThan(0);
    await collector.flushNow();

    expect(batches).toHaveLength(2);
    expect(batches[1]).toEqual(batches[0]);
    expect(collector.stats().bufferedEvents).toBe(0);
  });

  it("fits two full DOM snapshots into one batch with a single validation, not one per 25% cut", async () => {
    vi.useFakeTimers();
    const batches: AppDiagnosticsEventBatch[] = [];
    const collector = createCollector(async (batch) => { batches.push(batch); }, { mutationFlushMs: 25 });
    for (let index = 0; index < 1_999; index += 1) {
      const element = document.createElement("div");
      element.style.transitionProperty = "background-color, border-bottom-color, border-left-color";
      document.body.append(element);
    }
    const target = document.body.lastElementChild as HTMLElement;
    for (const pass of [0, 1]) {
      for (let index = 0; index < 8; index += 1) target.toggleAttribute("hidden", index % 2 === pass);
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(2_100);
    }
    const parse = vi.spyOn(appDiagnosticsEventBatchSchema, "parse");
    await collector.flushNow();

    expect(parse).toHaveBeenCalledTimes(1);
    const batch = batches[0]!;
    expect(new TextEncoder().encode(JSON.stringify(batch)).byteLength).toBeLessThanOrEqual(appDiagnosticsEventBatchMaxBytes);
    expect(batch.snapshots.length).toBeGreaterThan(0);
    expect(batch.snapshots.at(-1)!.truncated).toBe(true);
  }, 60_000);

  it("creates a bounded structural snapshot for flicker without text, values, ids, or URLs", async () => {
    vi.useFakeTimers();
    const batches: AppDiagnosticsEventBatch[] = [];
    const collector = createCollector(async (batch) => {
      batches.push(batch);
    }, { mutationFlushMs: 25 });
    const secret = document.createElement("input");
    secret.id = "customer-secret-id";
    secret.value = "terminal transcript secret";
    secret.setAttribute("src", "https://private.test/token");
    secret.textContent = "private chat text";
    secret.style.animationName = "password-hunter2";
    document.body.append(secret);

    for (let index = 0; index < 8; index += 1) {
      secret.className = `safe-class-${index}`;
      secret.toggleAttribute("hidden", index % 2 === 0);
    }
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(50);
    await collector.flushNow();

    const snapshots = batches.flatMap((batch) => batch.snapshots);
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]?.nodes.length).toBeLessThanOrEqual(2_000);
    const serialized = JSON.stringify(snapshots);
    expect(serialized).toContain("\"tag\":\"input\"");
    expect(serialized).not.toContain("customer-secret-id");
    expect(serialized).not.toContain("terminal transcript");
    expect(serialized).not.toContain("private chat");
    expect(serialized).not.toContain("private.test");
    expect(serialized).not.toContain("password-hunter2");
    expect(serialized).not.toContain("safe-class");
    expect(serialized).not.toContain("\"value\"");
  });

  it("excludes generic xterm subtree mutations but retains pane/runtime structural churn", async () => {
    vi.useFakeTimers();
    const batches: AppDiagnosticsEventBatch[] = [];
    const terminal = document.createElement("div");
    terminal.className = "terminal-xterm";
    const xterm = document.createElement("div");
    xterm.className = "xterm";
    terminal.append(xterm);
    document.body.append(terminal);
    const collector = createCollector(async (batch) => {
      batches.push(batch);
    }, { mutationFlushMs: 25 });

    for (let index = 0; index < 8; index += 1) {
      xterm.style.opacity = index % 2 === 0 ? "0.9" : "1";
    }
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(50);
    await collector.flushNow();
    expect(batches.flatMap((batch) => batch.events).filter((event) => event.category === "ANOMALY"))
      .toHaveLength(0);

    const runtime = document.createElement("section");
    runtime.dataset.roomRuntimeId = "room:structural-one";
    document.body.append(runtime);
    for (let index = 0; index < 8; index += 1) {
      runtime.toggleAttribute("hidden", index % 2 === 0);
    }
    await Promise.resolve();
    // 30/11 capture: terminal output re-armed the window, so the churn above was reported minutes late as one long "flicker".
    for (let tick = 0; tick < 4; tick += 1) {
      xterm.style.opacity = tick % 2 === 0 ? "0.9" : "1";
      await vi.advanceTimersByTimeAsync(20);
    }
    await collector.flushNow();
    const churn = batches.flatMap((batch) => batch.events)
      .find((event) => event.category === "ANOMALY" && event.anomaly === "VISIBILITY_CHURN");
    expect(churn).toBeDefined();
  });

  it("resets the frame clock while hidden so the first resumed frame is not a stall", async () => {
    const batches: AppDiagnosticsEventBatch[] = [];
    const frameCallbacks: FrameRequestCallback[] = [];
    let visibilityState: DocumentVisibilityState = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibilityState);
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      frameCallbacks.push(callback);
      return frameCallbacks.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);
    const collector = createCollector(async (batch) => {
      batches.push(batch);
    });

    visibilityState = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
    visibilityState = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
    frameCallbacks.shift()?.(10_000);
    await collector.flushNow();

    expect(batches.flatMap((batch) => batch.events)).not.toContainEqual(expect.objectContaining({
      category: "PERFORMANCE",
      metric: "FRAME_STALL"
    }));
  });

  it("names the script behind a long frame and records each slow interaction once, without element ids or URLs", async () => {
    let callback!: PerformanceObserverCallback;
    const observed: unknown[] = [];
    vi.stubGlobal("PerformanceObserver", class {
      static supportedEntryTypes = ["long-animation-frame", "layout-shift", "event"];
      constructor(observer: PerformanceObserverCallback) { callback = observer; }
      observe(options: unknown) { observed.push(options); }
      disconnect() {}
    });
    try {
      const batches: AppDiagnosticsEventBatch[] = [];
      const collector = createCollector(async (batch) => { batches.push(batch); });
      callback({ getEntries: () => [
        { entryType: "long-animation-frame", startTime: 1000, duration: 180, styleAndLayoutStart: 1160, scripts: [
          { invokerType: "event-listener", invoker: "BUTTON#user-chosen-id.onclick", duration: 150, forcedStyleAndLayoutDuration: 90, sourceFunctionName: "Xe",
            sourceURL: `${window.location.origin}/assets/index-abc123.js?v=1`, sourceCharPosition: 4567 },
          { invokerType: "user-callback", invoker: "Window.setTimeout", sourceURL: "https://cdn.example.com/x.js", duration: 20 }
        ] },
        { entryType: "event", name: "pointerdown", interactionId: 7, duration: 40 },
        { entryType: "event", name: "click", interactionId: 7, duration: 96 },
        { entryType: "event", name: "pointermove", interactionId: 0, duration: 300 }
      ] } as unknown as PerformanceObserverEntryList, {} as PerformanceObserver);
      await collector.flushNow();

      const events = batches.flatMap((batch) => batch.events);
      expect(observed).toContainEqual({ type: "long-animation-frame" });
      expect(events).toContainEqual(expect.objectContaining({ metric: "LONG_TASK", durationMs: 180, longTaskScript: {
        invokerType: "event-listener", invoker: "BUTTON.onclick", sourceFile: "index-abc123.js", sourceFunctionName: "Xe",
        sourceCharPosition: 4567, durationMs: 150, forcedLayoutMs: 90, frameLayoutMs: 20
      } }));
      expect(events.filter((event) => event.category === "PERFORMANCE" && event.metric === "INTERACTION_LATENCY"))
        .toEqual([expect.objectContaining({ durationMs: 96 })]);
    } finally { vi.unstubAllGlobals(); }
  });

  it("names the code behind slow layout reads inside a room switch, then restores the page's own accessors", async () => {
    const batches: AppDiagnosticsEventBatch[] = [];
    const collector = createCollector(async (batch) => { batches.push(batch); });
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth")!;
    const slowDescriptor = { ...original, get() { const end = performance.now() + 3; while (performance.now() < end); return 42; } };
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", slowDescriptor);
    try {
      const measureToolbar = () => document.body.offsetWidth;
      window.dispatchEvent(new CustomEvent("space:app-diagnostics-performance", {
        detail: { category: "PERFORMANCE", metric: "ROOM_PRESENTATION", phase: "START", roomId: "room:layout-one", durationMs: 0 }
      }));
      expect([measureToolbar(), await Promise.resolve().then(measureToolbar)]).toEqual([42, 42]);
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth")!.get).toBe(slowDescriptor.get);
      measureToolbar();
      await collector.flushNow();
    } finally { Object.defineProperty(HTMLElement.prototype, "offsetWidth", original); }

    const reads = batches.flatMap((batch) => batch.events).filter((event) => event.category === "PERFORMANCE" && event.metric === "ROOM_LAYOUT_READ");
    expect(reads[0]).toMatchObject({ phase: "COMPLETE", roomId: "room:layout-one", totalCount: 2 });
    expect(reads.slice(1)).toHaveLength(2);
    for (const read of reads.slice(1)) expect(read).toMatchObject({ phase: "SAMPLE", totalCount: 1, layoutRead: {
      property: "offsetWidth", frames: expect.arrayContaining([expect.objectContaining({ sourceFunctionName: "measureToolbar" })]) } });
    expect((reads[1] as { layoutRead: { frames: unknown[] } }).layoutRead.frames[0]).toMatchObject({ sourceFunctionName: "measureToolbar" });
  });

  it("records an unchanged terminal again only after 30 s, not on every sample", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((frame) => frames.push(frame));
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);
    const layer = document.createElement("section");
    layer.className = "room-runtime-layer";
    layer.dataset.presentationState = "displayed";
    const pane = document.createElement("article");
    pane.className = "pane-card";
    Object.assign(pane.dataset, { paneMode: "TERMINAL", spacePaneId: "pane:render-one", spaceRoomId: "room:render-one" });
    layer.append(pane);
    document.body.append(layer);
    const batches: AppDiagnosticsEventBatch[] = [];
    const collector = createCollector(async (batch) => { batches.push(batch); });
    // Every other sample costs 3 ms (a busy runner): the sampler's BUDGET_LIMITED flag is no change of the pane.
    let calls = 0, clock = 0;
    const slow = vi.spyOn(performance, "now").mockImplementation(() => (++calls % 4 === 2 ? clock += 3 : clock));

    const start = Date.now();
    for (let second = 1; second <= 31; second++) {
      vi.setSystemTime(start + second * 1_000);
      frames.shift()?.(second * 1_000);
    }
    slow.mockRestore();
    await collector.flushNow();

    const renders = batches.flatMap((batch) => batch.events)
      .filter((event) => event.category === "PERFORMANCE" && event.metric === "TERMINAL_RENDER");
    expect(renders).toHaveLength(2);
  });

  it("still uploads a batch when the clock was set back between two events", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const upload = vi.fn(async () => undefined);
    const collector = createCollector(upload);
    collector.record({ category: "LIFECYCLE", event: "PAGE_SHOW" });
    vi.setSystemTime(Date.now() - 60_000);
    collector.record({ category: "LIFECYCLE", event: "PAGE_SHOW" });
    await collector.flushNow();
    expect(upload).toHaveBeenCalledOnce();
    expect(collector.stats().bufferedEvents).toBe(0);
  });

  it("aborts pending uploads and restores instrumented browser primitives immediately on stop", async () => {
    const observed: { signal: AbortSignal | null } = { signal: null };
    const originalFetch = window.fetch;
    const collector = createCollector((_batch, signal) => new Promise<void>((_resolve, reject) => {
      observed.signal = signal;
      signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
    }));

    const pending = collector.flushNow();
    collector.stop();
    await pending;

    expect(observed.signal?.aborted).toBe(true);
    expect(window.fetch).toBe(originalFetch);
    expect(collector.stats().isCollecting).toBe(false);
  });
});
