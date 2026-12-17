import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ModelCatalogDisclosure, type ModelMenuState } from "../src/features/codex-model-picker/ModelCatalogDisclosure.js";
import { CodexModelPicker } from "../src/features/codex-model-picker/CodexModelPicker.js";
import type { PaneCliModelSettings } from "@space/contracts";

const model = {id:"deployment", displayName:"Test deployment", isDefault:true, defaultReasoningEffort:"high", supportedReasoningEfforts:["high"]};
const settings: PaneCliModelSettings = {sessionId:"fixture", threadId:null, controlMode:"DIRECT", isTurnActive:false, current:{modelId:model.id,reasoningEffort:"high"}, models:[model]};
const reason = "Live Codex model control is unavailable; the current CLI session was left unchanged.";
it("keeps a single click open as discovery completes, without changing the model or submitting a turn", () => {
  const retry = vi.fn(async () => {}), onSwitch = vi.fn();
  const props = {attached:true, error:null, effort:null, retry};
  const {rerender} = render(<ModelCatalogDisclosure {...props}>{null}</ModelCatalogDisclosure>);
  fireEvent.click(screen.getByRole("button",{name:"Model availability"}));
  expect(screen.getByRole("status").textContent).toBe("Loading models…"); expect(retry).not.toHaveBeenCalled();
  const ready = (menu:ModelMenuState) => <CodexModelPicker compact settings={settings} menuState={menu} onSwitch={onSwitch} />;
  rerender(<ModelCatalogDisclosure {...props}>{ready}</ModelCatalogDisclosure>);
  expect(screen.getByRole("combobox", {name:"Model"})).toBeTruthy(); expect(onSwitch).not.toHaveBeenCalled();
});
it("shows the refusal after a retry, does not double-submit, and does not reopen a dismissed menu", async () => {
  let finish!: () => void;
  const retry = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  const props = {attached:true,error:reason,effort:null,retry};
  const {rerender} = render(<ModelCatalogDisclosure {...props}>{null}</ModelCatalogDisclosure>);
  const chip = screen.getByRole("button",{name:"Model availability"}); fireEvent.click(chip);
  expect(screen.getByRole("status").textContent).toBe(`${reason} Retrying…`);
  const again = screen.getByRole("button",{name:"Retry model list"}); expect((again as HTMLButtonElement).disabled).toBe(true);
  await act(async () => { finish(); }); expect(screen.getByRole("status").textContent).toBe(reason);
  fireEvent.click(again); expect(retry).toHaveBeenCalledTimes(2);
  fireEvent.keyDown(document,{key:"Escape"}); expect(screen.queryByRole("region")).toBeNull(); expect(document.activeElement).toBe(chip);
  await act(async () => { finish(); }); rerender(<ModelCatalogDisclosure {...props}>{menu => <CodexModelPicker compact settings={settings} menuState={menu} onSwitch={vi.fn()} />}</ModelCatalogDisclosure>);
  expect(screen.queryByRole("dialog")).toBeNull();
});
it("never fetches on render or retries through a detached pane", () => {
  const retry = vi.fn(); render(<ModelCatalogDisclosure attached={false} error={reason} effort={null} retry={retry}>{null}</ModelCatalogDisclosure>);
  const chip = screen.getByRole("button",{name:"Model availability"}); expect((chip as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(chip); expect(retry).not.toHaveBeenCalled(); expect(screen.queryByRole("region")).toBeNull();
});
