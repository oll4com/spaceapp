import { useWorkspaceSurface } from "../ui-theme/WorkspaceSurface.js";
import { GripVertical, Pin, X } from "../ui-theme/app-icons.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { clipboardTextMaxCharacters } from "@space/contracts";
import { api } from "../../api.js";
import { useDismissibleToolbarLayer } from "../../icon-toolbar.js";
import { useRailMenuDodge } from "../rail-popover.js";
import {
  clipboardCharacterCount,
  notifyClipboardUpdated
} from "./clipboard-events.js";
import { STICKY_NOTE_COLORS, type StickyNoteColor, type StickyWindowState } from "./sticky-note-windows.js";

export { STICKY_NOTE_COLORS, useStickyNoteWindows, type StickyNoteColor, type StickyWindowState } from "./sticky-note-windows.js";

interface StickyNoteWindowProps {
  id: string;
  initialText?: string;
  itemId?: string;
  color?: StickyNoteColor;
  initialX?: number;
  initialY?: number;
  zIndex?: number;
  onClose: () => void;
  onSaved?: () => void;
  onUpdateText?: (text: string) => void;
  onUpdateColor?: (color: StickyNoteColor) => void;
  onUpdatePosition?: (x: number, y: number) => void;
  /** The clipboard item that now holds this note's text. */
  onUpdateItemId?: (itemId: string) => void;
  onFocus?: () => void;
}

/** Floating, draggable, luminous sticky note window */
export function StickyNoteWindow({
  initialText = "",
  itemId,
  color: initialColor = "yellow",
  initialX = 120,
  initialY = 120,
  zIndex = 210,
  onClose,
  onSaved,
  onUpdateText,
  onUpdateColor,
  onUpdatePosition,
  onUpdateItemId,
  onFocus
}: StickyNoteWindowProps) {
  const embedded = useWorkspaceSurface();
  const [text, setText] = useState(initialText);
  const [color, setColor] = useState<StickyNoteColor>(initialColor);
  const [pos, setPos] = useState({ x: initialX, y: initialY });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showColorPicker, setShowColorPicker] = useState(false);
  const colorPickerRef = useRef<HTMLDivElement>(null);
  useDismissibleToolbarLayer({ containerRef: colorPickerRef, active: showColorPicker, onDismiss: () => setShowColorPicker(false) });
  const [isDragging, setIsDragging] = useState(false);

  const initialTextRef = useRef(initialText);
  const dragRef = useRef<{ startX: number; startY: number; winX: number; winY: number } | null>(null);
  const windowRef = useRef<HTMLDivElement | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const charCount = clipboardCharacterCount(text);

  const dodgeShiftX = useRailMenuDodge(windowRef, {
    x: pos.x,
    y: pos.y,
    isDragging
  });

  const latestTextRef = useRef(text);
  latestTextRef.current = text;

  // Follow the initialText prop only when the parent changes it (e.g. the note was
  // reopened from the clipboard); local typing never snaps back to an old prop value.
  const lastInitialTextPropRef = useRef(initialText);
  useEffect(() => {
    if (initialText === lastInitialTextPropRef.current) return;
    lastInitialTextPropRef.current = initialText;
    if (initialText !== latestTextRef.current) {
      initialTextRef.current = initialText;
      setText(initialText);
    }
  }, [initialText]);

  const lastInitialColorRef = useRef(initialColor);
  // Keep color updated if prop changes externally
  useEffect(() => {
    if (initialColor !== lastInitialColorRef.current) {
      lastInitialColorRef.current = initialColor;
      setColor(initialColor);
    }
  }, [initialColor]);

  // One clipboard item holds the note: each save changes that item's text in place, so an agent note stays an agent note
  // with its room, pane and created time. A note deleted meanwhile is saved again as a new manual note.
  const itemIdRef = useRef(itemId);
  const persistRef = useRef<(value: string) => Promise<void>>(async () => undefined);
  persistRef.current = async (value: string) => {
    setSaving(true);
    try {
      const previousId = itemIdRef.current;
      const saved = previousId
        ? await api.updateClipboardNoteText(previousId, value).catch((err: unknown) => {
            if ((err as { status?: number }).status === 404) return api.createClipboardItem({ text: value, source: "MANUAL_NOTE" });
            throw err;
          })
        : await api.createClipboardItem({ text: value, source: "MANUAL_NOTE" });
      initialTextRef.current = value;
      itemIdRef.current = saved.id;
      if (saved.id !== previousId) onUpdateItemId?.(saved.id);
      notifyClipboardUpdated();
      setSaved(true);
      onSaved?.();
      setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save note.");
    } finally {
      setSaving(false);
    }
  };

  const hasUnsavedText = (value: string) =>
    value !== initialTextRef.current && Boolean(value.trim()) && clipboardCharacterCount(value) <= clipboardTextMaxCharacters;

  // Auto-save debounced when text is modified by user
  useEffect(() => {
    if (!hasUnsavedText(text)) return;
    if (charCount > clipboardTextMaxCharacters) return;

    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    setSaved(false);

    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      void persistRef.current(text);
    }, 1200);

    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, [text, charCount]);

  // Closing the note right after typing still saves the last edit.
  useEffect(() => () => {
    if (hasUnsavedText(latestTextRef.current)) void persistRef.current(latestTextRef.current);
  }, []);

  const handleTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.currentTarget.value;
    setText(val);
    setError(null);
    onUpdateText?.(val);
  };

  const handleColorSelect = (newColor: StickyNoteColor) => {
    setColor(newColor);
    setShowColorPicker(false);
    onUpdateColor?.(newColor);
  };

  const onDragHandleMouseDown = useCallback((event: React.MouseEvent) => {
    event.preventDefault();
    onFocus?.();
    const currentVisualX = pos.x - dodgeShiftX;
    setIsDragging(true);
    if (dodgeShiftX > 0) {
      setPos({ x: currentVisualX, y: pos.y });
      onUpdatePosition?.(currentVisualX, pos.y);
    }
    dragRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      winX: currentVisualX,
      winY: pos.y
    };

    const onMouseMove = (e: MouseEvent) => {
      if (!dragRef.current) return;
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      const nextX = Math.max(8, dragRef.current.winX + dx);
      const nextY = Math.max(8, dragRef.current.winY + dy);
      setPos({ x: nextX, y: nextY });
      onUpdatePosition?.(nextX, nextY);
    };

    const onMouseUp = () => {
      dragRef.current = null;
      setIsDragging(false);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  }, [pos, dodgeShiftX, onFocus, onUpdatePosition]);

  return (
    <div
      ref={windowRef}
      className="sticky-note-window"
      data-sticky-color={color}
      style={embedded ? undefined : {
        left: pos.x,
        top: pos.y,
        zIndex,
        transform: dodgeShiftX > 0 ? `translateX(-${dodgeShiftX}px)` : undefined,
        transition: isDragging ? "none" : "transform 0.22s cubic-bezier(0.2, 0, 0, 1), box-shadow 0.2s ease, border-color 0.2s ease"
      }}
      data-space-clipboard-capture="off"
      onMouseDown={onFocus}
    >
      <div
        className="sticky-note-titlebar"
        onMouseDown={embedded ? undefined : onDragHandleMouseDown}
        role="toolbar"
        aria-label="Drag sticky note"
      >
        <span className="sticky-note-drag-handle" title="Drag to move">
          <GripVertical aria-hidden="true" className="sticky-note-drag-icon" />
        </span>
        <Pin aria-hidden="true" className="sticky-note-pin-icon" />
        <span className="sticky-note-title">Sticky Note</span>

        <div className="sticky-note-status">
          {saving ? <span className="sticky-saving">Saving…</span> : null}
          {saved ? <span className="sticky-saved">✓ Saved</span> : null}
          {error ? <span className="sticky-error" title={error}>! Error</span> : null}
        </div>

        <div ref={colorPickerRef} className="sticky-note-color-picker-wrapper">
          <button
            type="button"
            className="sticky-note-color-toggle"
            aria-label="Change sticky note color"
            title="Change sticky note color"
            onClick={(e) => {
              e.stopPropagation();
              setShowColorPicker((prev) => !prev);
            }}
          >
            <span
              className="sticky-note-color-current-dot"
              style={{ background: STICKY_NOTE_COLORS.find((c) => c.id === color)?.swatch ?? "#fde047" }}
            />
          </button>

          {showColorPicker ? (
            <div
              className="sticky-note-color-palette"
              role="menu"
              aria-label="Sticky note colors"
              onClick={(e) => e.stopPropagation()}
            >
              {STICKY_NOTE_COLORS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`sticky-note-palette-dot${color === c.id ? " is-selected" : ""}`}
                  style={{ background: c.swatch }}
                  title={c.label}
                  aria-label={c.label}
                  onClick={() => handleColorSelect(c.id)}
                />
              ))}
            </div>
          ) : null}
        </div>

        <button
          type="button"
          className="sticky-note-close"
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          aria-label="Close sticky note"
          title="Close note"
        >
          <X aria-hidden="true" />
        </button>
      </div>

      <textarea
        className="sticky-note-textarea"
        value={text}
        onChange={handleTextChange}
        placeholder="Write your note… auto-saves to Clipboard"
        maxLength={clipboardTextMaxCharacters + 1}
        aria-label="Sticky note content"
        spellCheck="false"
      />

      <div className="sticky-note-footer">
        <span
          className={charCount > clipboardTextMaxCharacters ? "sticky-char-count bad" : "sticky-char-count"}
        >
          {charCount.toLocaleString()} / {clipboardTextMaxCharacters.toLocaleString()}
        </span>
      </div>
    </div>
  );
}

/** Renders all open sticky note windows as a desktop overlay layer */
export function StickyNoteLayer({
  windows,
  onClose,
  onUpdateText,
  onUpdateColor,
  onUpdatePosition,
  onUpdateItemId,
  onBringToFront
}: {
  windows: StickyWindowState[];
  onClose: (id: string) => void;
  onUpdateText?: (id: string, text: string) => void;
  onUpdateColor?: (id: string, color: StickyNoteColor) => void;
  onUpdatePosition?: (id: string, x: number, y: number) => void;
  onUpdateItemId?: (id: string, itemId: string) => void;
  onBringToFront?: (id: string) => void;
}) {
  if (windows.length === 0) return null;

  return (
    <div className="sticky-note-layer" aria-label="Floating sticky notes">
      {windows.map((win) => (
        <StickyNoteWindow
          key={win.id}
          id={win.id}
          initialText={win.text}
          itemId={win.itemId}
          color={win.color}
          initialX={win.x}
          initialY={win.y}
          zIndex={win.zIndex}
          onClose={() => onClose(win.id)}
          onUpdateText={(text) => onUpdateText?.(win.id, text)}
          onUpdateColor={(color) => onUpdateColor?.(win.id, color)}
          onUpdatePosition={(x, y) => onUpdatePosition?.(win.id, x, y)}
          onUpdateItemId={(itemId) => onUpdateItemId?.(win.id, itemId)}
          onFocus={() => onBringToFront?.(win.id)}
        />
      ))}
    </div>
  );
}
