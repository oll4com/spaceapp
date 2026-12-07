import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { taskTitleSettingsSchema } from "@space/contracts";
import { api } from "../src/api.js";
import { TaskTitleSettings } from "../src/features/task-titles/TaskTitleSettings.js";
vi.mock("../src/api.js", () => ({ api: { taskTitleSettings: vi.fn(), taskTitleAvailability: vi.fn(), updateTaskTitleSettings: vi.fn() } }));
afterEach(cleanup);
const show = (localModel: boolean, localModelAvailable: boolean) => {
  vi.mocked(api.taskTitleSettings).mockResolvedValue(taskTitleSettingsSchema.parse({ localModel }));
  vi.mocked(api.taskTitleAvailability).mockResolvedValue({ candidates: [], localModelAvailable });
  render(<TaskTitleSettings />);
};
describe("task title settings: SpaceApp Model toggle (plan G4TViMv5ia8q step 9)", () => {
  it("offers the toggle where the model is installed", async () => {
    show(false, true);
    expect(await screen.findByRole("switch", { name: /SpaceApp Model/ })).toBeTruthy();
  });
  it("explains how to install it where it is not, instead of a toggle that does nothing", async () => {
    show(false, false);
    expect(await screen.findByText(/not installed/)).toBeTruthy();
    expect(screen.queryByRole("switch", { name: /SpaceApp Model/ })).toBeNull();
  });
  it("keeps a toggle already on visible so it can be turned off", async () => {
    show(true, false);
    expect(await screen.findByRole("switch", { name: /SpaceApp Model/ })).toBeTruthy();
  });
});
