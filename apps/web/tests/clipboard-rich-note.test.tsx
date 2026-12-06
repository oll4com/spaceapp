import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import RichNoteEditor from "../src/features/clipboard-dock/RichNoteEditor.js";

afterEach(cleanup);
// jsdom has no layout; ProseMirror asks for rects when it scrolls the caret into view.
const noRects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
for (const proto of [Range.prototype, Element.prototype, Text.prototype] as Array<{ getClientRects?: () => DOMRectList; getBoundingClientRect?: () => DOMRect }>) {
  proto.getClientRects ??= noRects;
  proto.getBoundingClientRect ??= () => new DOMRect();
}

describe("the Clipboard note's rich-text editor (Tiptap, plan clipboard:uY7PO19Wt0Ke)", () => {
  it("shows Markdown formatted and gives the edited note back as Markdown", async () => {
    const onChange = vi.fn();
    render(<RichNoteEditor label="Manual clipboard note" value={"# Plan\n\n- **one**\n- two"} onChange={onChange} />);
    const box = await screen.findByRole("textbox", { name: "Manual clipboard note" });
    expect(box.querySelector("h1")?.textContent).toBe("Plan");
    expect(box.querySelector("li strong")?.textContent).toBe("one");
    const editor = (box as HTMLElement & { editor?: { commands: { insertContent(text: string): void } } }).editor;
    expect(editor).toBeTruthy();
    act(() => editor!.commands.insertContent(" more"));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const markdown = onChange.mock.calls.at(-1)![0] as string;
    expect(markdown).toContain("# Plan");
    expect(markdown).toMatch(/- \*\*one\*\*/);
    expect(markdown).toContain("more");
  });
});
