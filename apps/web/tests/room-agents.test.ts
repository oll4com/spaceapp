import { afterEach, expect, it, vi } from "vitest";
import { forgetRoomAgents, readRoomAgents } from "../src/features/agents-dashboard/room-agents.js";

const { dashboardAgents } = vi.hoisted(() => ({ dashboardAgents: vi.fn() }));
vi.mock("../src/api.js", () => ({ api: { dashboardAgents } }));
afterEach(() => { vi.useRealTimers(); forgetRoomAgents(); });

it("answers two polls of a room with one request, reads again for the next round and never keeps a failure", async () => {
  vi.useFakeTimers();
  dashboardAgents.mockResolvedValue({ data: [] });
  await Promise.all([readRoomAgents("room:a"), readRoomAgents("room:a"), readRoomAgents("room:b")]);
  expect(dashboardAgents).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(2_500);
  dashboardAgents.mockRejectedValueOnce(new Error("offline"));
  await expect(readRoomAgents("room:a")).rejects.toThrow("offline");
  await expect(readRoomAgents("room:a")).resolves.toEqual({ data: [] });
  expect(dashboardAgents).toHaveBeenCalledTimes(4);
});
