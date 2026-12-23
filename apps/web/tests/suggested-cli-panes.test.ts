import { expect, it } from "vitest";
import { suggestedCliPanes } from "../src/features/rooms-dock/RoomLimitSettingsCard.js";

it("suggests CLI panes from memory and cores, at least one", () => {
  expect(suggestedCliPanes(8e9, 8)).toBe(8);
  expect(suggestedCliPanes(64e9, 4)).toBe(8);
  expect(suggestedCliPanes(0.5e9, 1)).toBe(1);
});
