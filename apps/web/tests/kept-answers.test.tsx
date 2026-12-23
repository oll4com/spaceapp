import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Pane } from "@space/contracts";

const kept = vi.hoisted(() => new Map<string, unknown>());
const apiMock = vi.hoisted(() => ({ monitoringCopilotState: vi.fn(), mailAccounts: vi.fn(), mailLabels: vi.fn(), mailThreads: vi.fn(), updateMailCopilotView: vi.fn(async () => undefined),
  mailCopilotSettings: vi.fn(), connectors: vi.fn(), mailCopilotRun: vi.fn(), mailCopilotEvents: vi.fn(), cliRuntimes: vi.fn(async () => null), cliRuntimesSnapshot: vi.fn(() => null) }));
vi.mock("../src/api.js", () => ({ api: apiMock }));

import { useMonitoringCopilotData } from "../src/features/monitoring-copilot-pane/useMonitoringCopilot.js";
import { useMailCopilotData } from "../src/features/mail-copilot-pane/useMailCopilot.js";
import { useMailbox } from "../src/features/mail-copilot-pane/useMailbox.js";
import { forgetKeptAnswers, keptAnswer } from "../src/features/copilot-kit/kept-answers.js";

/** The few IndexedDB calls kept-answers makes; jsdom has none. */
function fakeIndexedDb() {
  const answered = <T,>(result: T) => { const request = { result, onsuccess: null as null | (() => void) }; queueMicrotask(() => request.onsuccess?.()); return request; };
  const store = { get: (key: string) => answered(structuredClone(kept.get(key))), put: (value: unknown, key: string) => { kept.set(key, structuredClone(value)); }, clear: () => kept.clear(), index: () => ({ openCursor: () => answered(null) }) };
  const db = { transaction: () => { const transaction = { objectStore: () => store, oncomplete: null as null | (() => void) }; setTimeout(() => transaction.oncomplete?.(), 0); return transaction; } };
  return { open: () => answered(db) };
}
const held = <T,>() => { let answer!: (value: T) => void; return { promise: new Promise<T>((resolve) => { answer = resolve; }), answer }; };
const pane = { id: "pane:kept00001" } as Pane;

describe("copilot panes open with their last answers (operator 22/12)", () => {
  beforeEach(() => { vi.stubGlobal("indexedDB", fakeIndexedDb()); vi.stubGlobal("IDBKeyRange", { upperBound: () => null }); });
  afterEach(() => { cleanup(); kept.clear(); vi.clearAllMocks(); });

  it("shows the last state at once as not live, then the read's", async () => {
    const state = (firing: number) => ({ metadata: { settings: { paused: false } }, summary: { firing } });
    apiMock.monitoringCopilotState.mockResolvedValueOnce(state(1));
    const first = renderHook(() => useMonitoringCopilotData(pane, true));
    await waitFor(() => expect(first.result.current.live).toBe(true));
    first.unmount();

    const read = held<unknown>();
    apiMock.monitoringCopilotState.mockReturnValueOnce(read.promise);
    const { result } = renderHook(() => useMonitoringCopilotData(pane, true));
    await waitFor(() => expect(result.current.state).toEqual(state(1)));
    expect(result.current.live).toBe(false); // settings and Start/Stop wait
    await act(async () => read.answer(state(2)));
    expect(result.current).toMatchObject({ live: true, state: state(2) });
  });

  it("never shows settings or a waiting decision from the kept copy", async () => {
    apiMock.mailCopilotSettings.mockResolvedValueOnce({ metadata: { settings: { paused: true } } });
    apiMock.connectors.mockResolvedValue({ accounts: [{ provider: "GOOGLE", email: "me@example.invalid" }] });
    apiMock.mailCopilotRun.mockResolvedValue({ status: "RUNNING", pending: [{ id: "mailrev:1", kind: "REVIEW" }] });
    apiMock.mailCopilotEvents.mockResolvedValue({ events: [{ id: "event:1" }] });
    const first = renderHook(() => useMailCopilotData(pane, true));
    await waitFor(() => expect(first.result.current.settings).not.toBeNull());
    first.unmount();

    apiMock.mailCopilotSettings.mockReturnValueOnce(new Promise(() => undefined));
    const { result } = renderHook(() => useMailCopilotData(pane, true));
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));
    expect(result.current).toMatchObject({ settings: null, run: { status: "RUNNING", pending: [] }, events: [{ id: "event:1" }] });
  });

  it("opens the mailbox with its last list without Load more, and sign out forgets it", async () => {
    apiMock.mailAccounts.mockResolvedValue({ accounts: [] });
    apiMock.mailLabels.mockResolvedValue({ labels: [] });
    apiMock.mailThreads.mockResolvedValueOnce({ threads: [{ threadId: "t1" }], nextPageToken: "page2", errors: [] });
    const first = renderHook(() => useMailbox(pane.id, true));
    await waitFor(() => expect(first.result.current.nextPageToken).toBe("page2"));
    first.unmount();

    const read = held<unknown>();
    apiMock.mailThreads.mockReturnValueOnce(read.promise);
    const { result } = renderHook(() => useMailbox(pane.id, true));
    await waitFor(() => expect(result.current.threads).toEqual([{ threadId: "t1" }]));
    expect(result.current).toMatchObject({ nextPageToken: null, loading: true });
    await act(async () => read.answer({ threads: [{ threadId: "t2" }], nextPageToken: null, errors: [] }));
    expect(result.current.threads).toEqual([{ threadId: "t2" }]);

    await forgetKeptAnswers();
    expect(await keptAnswer(`mailbox:${pane.id}:all:INBOX`)).toBeNull();
  });
});
