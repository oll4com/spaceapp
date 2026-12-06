import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";

/**
 * The manual note's rich-text editor (Tiptap, plan clipboard:uY7PO19Wt0Ke): headings, lists, bold, code and links while you type,
 * saved as Markdown so the clip stays plain text everywhere else. Lazy: only loads when "Rich text" is on.
 */
export default function RichNoteEditor({ value, onChange, label }: { value: string; onChange(markdown: string): void; label: string }) {
  const editor = useEditor({
    extensions: [StarterKit, Markdown],
    content: value,
    contentType: "markdown",
    autofocus: "end",
    immediatelyRender: true,
    editorProps: { attributes: { class: "dock-kit-field clipboard-rich-note", role: "textbox", "aria-multiline": "true", "aria-label": label } },
    onUpdate: ({ editor: current }) => onChange(current.isEmpty ? "" : current.getMarkdown())
  });
  return <EditorContent editor={editor} />;
}
