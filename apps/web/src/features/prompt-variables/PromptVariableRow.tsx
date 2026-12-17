import { useId } from "react";
import type { PromptVariable } from "@space/contracts";
import { Pencil, TextCursorInput, Trash2 } from "../ui-theme/app-icons.js";

interface PromptVariableRowProps {
  variable: PromptVariable;
  onInsert?: (variable: PromptVariable) => void;
  onEdit: (variable: PromptVariable) => void;
  onDelete: (variable: PromptVariable) => void;
}

export function PromptVariableRow({ variable, onInsert, onEdit, onDelete }: PromptVariableRowProps) {
  const tagId = useId();
  const tag = `#${variable.name}`;
  const metadata = [variable.label, variable.category, variable.description].filter(Boolean).join(" · ");
  const content = <>
    <span id={tagId} className="terminal-variable-tag" title={metadata ? `${tag} · ${metadata}` : tag}>{tag}</span>
    <span className="terminal-variable-preview" data-sensitive-masked="manual">{variable.value}</span>
    {metadata && <span className="terminal-variable-meta" title={metadata}>{variable.label || variable.category || variable.description}</span>}
  </>;

  return <div role="listitem" className="terminal-variable-row">
    {onInsert ? (
      <button type="button" className="terminal-variable-summary" aria-label="Insert" aria-describedby={tagId}
        title={`Insert ${tag}`} onClick={() => onInsert(variable)}>
        {content}
        <span className="terminal-variable-insert" aria-hidden="true"><TextCursorInput /><span>Insert</span></span>
      </button>
    ) : <div className="terminal-variable-summary">{content}</div>}
    <div className="terminal-variable-tools">
      <button type="button" onClick={() => onEdit(variable)} aria-label={`Edit ${tag}`} title={`Edit ${tag}`}>
        <Pencil aria-hidden="true" />
      </button>
      <button type="button" className="is-delete" onClick={() => onDelete(variable)} aria-label={`Delete ${tag}`} title={`Delete ${tag}`}>
        <Trash2 aria-hidden="true" />
      </button>
    </div>
  </div>;
}
