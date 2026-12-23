import { railPopoverPosition, useMenuWheel } from "../rail-popover.js";
import { OSK_CLI_COMMANDS, cliShortcutOnThisInstall, type OskCliCommand } from "./cli-shortcuts.js";
import { Keyboard, X, Zap, Sparkles } from "../ui-theme/app-icons.js";
import { OSK_AUTOCOMPLETE_STORAGE_KEY, getAutocompleteSuggestions } from "./osk-autocomplete.js";
import { createPortal } from "react-dom";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { getSpaceRuntime } from "../../runtime/SpaceRuntime.js";
import { VoiceInputButton } from "../voice-input/VoiceInputButton.js";
import { useOptionalVoiceInput } from "../voice-input/VoiceInputProvider.js";
import type { RoomTheme } from "../room-theme/RoomThemeMenu.js";
import { saveUserSettingDebounced } from "../user-settings/user-settings-manager.js";
import "./osk-keyboard.css";

export const OSK_PANEL_ID = "space-osk-keyboard";
export const OSK_POSITION_STORAGE_KEY = "space.osk.position";
export const OSK_SCALE_STORAGE_KEY = "space.osk.scale";
export const OSK_LANG_STORAGE_KEY = "space.osk.lang";
export { OSK_AUTOCOMPLETE_STORAGE_KEY, getAutocompleteSuggestions } from "./osk-autocomplete.js";

const VIEWPORT_MARGIN_PX = 8;
const DEFAULT_PANEL_WIDTH_PX = 620;
const DEFAULT_PANEL_HEIGHT_PX = 300;
const MAX_DRAG_DISTANCE_PX = 12;
const OSK_SCALE_MIN = 0.7;
const OSK_SCALE_MAX = 1.6;
const OSK_SCALE_STEP = 0.1;
const OSK_SCALE_DEFAULT = 1;

type OskLanguage = "en" | "el";
type OskKeyKind = "char" | "space" | "backspace" | "enter" | "tab" | "shift" | "ctrl" | "escape" | "arrow";

type OskKey = {
  id: string;
  kind: OskKeyKind;
  label: string;
  value: string;
  code: string;
  className?: string;
  wide?: boolean;
};

export type OnScreenKeyboardInput = {
  key: string;
  code: string;
  shiftKey: boolean;
  ctrlKey?: boolean;
  text: string | null;
  terminalData: string;
};

export { OSK_CLI_COMMANDS, OSK_ESC_COMMAND, OSK_ENTER_COMMAND, type OskCliCommand } from "./cli-shortcuts.js";

const LETTER_ROWS: OskKey[][] = [
  ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"].map((value) => ({ id: value, kind: "char", label: value, value, code: `Digit${value}` })),
  ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"].map((value) => ({ id: value, kind: "char", label: value, value, code: `Key${value.toUpperCase()}` })),
  ["a", "s", "d", "f", "g", "h", "j", "k", "l"].map((value) => ({ id: value, kind: "char", label: value, value, code: `Key${value.toUpperCase()}` })),
  ["z", "x", "c", "v", "b", "n", "m"].map((value) => ({ id: value, kind: "char", label: value, value, code: `Key${value.toUpperCase()}` }))
];

const GREEK_LETTER_ROWS: { char: string; code: string }[][] = [
  ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"].map((char) => ({ char, code: `Digit${char}` })),
  [
    { char: ";", code: "Semicolon" },
    { char: "ς", code: "KeyQ" },
    { char: "ε", code: "KeyW" },
    { char: "ρ", code: "KeyE" },
    { char: "τ", code: "KeyR" },
    { char: "υ", code: "KeyT" },
    { char: "θ", code: "KeyY" },
    { char: "ι", code: "KeyU" },
    { char: "ο", code: "KeyI" },
    { char: "π", code: "KeyP" }
  ],
  [
    { char: "α", code: "KeyA" },
    { char: "σ", code: "KeyS" },
    { char: "δ", code: "KeyD" },
    { char: "φ", code: "KeyF" },
    { char: "γ", code: "KeyG" },
    { char: "η", code: "KeyH" },
    { char: "ξ", code: "KeyJ" },
    { char: "κ", code: "KeyK" },
    { char: "λ", code: "KeyL" }
  ],
  [
    { char: "ζ", code: "KeyZ" },
    { char: "χ", code: "KeyX" },
    { char: "ψ", code: "KeyC" },
    { char: "ω", code: "KeyV" },
    { char: "β", code: "KeyB" },
    { char: "ν", code: "KeyN" },
    { char: "μ", code: "KeyM" }
  ]
];

function getLetterRows(lang: OskLanguage): OskKey[][] {
  if (lang === "el") {
    return GREEK_LETTER_ROWS.map((row) =>
      row.map(({ char, code }) => ({ id: char, kind: "char" as const, label: char, value: char, code }))
    );
  }
  return LETTER_ROWS;
}

const SHIFTED_SYMBOLS: Record<string, string> = {
  "1": "!",
  "2": "@",
  "3": "#",
  "4": "$",
  "5": "%",
  "6": "^",
  "7": "&",
  "8": "*",
  "9": "(",
  "0": ")",
  ";": ":"
};

const SYMBOL_ROWS: OskKey[][] = [
  [
    { id: "/", kind: "char", label: "/", value: "/", code: "Slash" },
    { id: "-", kind: "char", label: "-", value: "-", code: "Minus" },
    { id: "_", kind: "char", label: "_", value: "_", code: "Minus" },
    { id: ".", kind: "char", label: ".", value: ".", code: "Period" },
    { id: ",", kind: "char", label: ",", value: ",", code: "Comma" },
    { id: ":", kind: "char", label: ":", value: ":", code: "Semicolon" },
    { id: ";", kind: "char", label: ";", value: ";", code: "Semicolon" },
    { id: "@", kind: "char", label: "@", value: "@", code: "Digit2" },
    { id: "=", kind: "char", label: "=", value: "=", code: "Equal" },
    { id: "+", kind: "char", label: "+", value: "+", code: "Equal" }
  ],
  [
    { id: "!", kind: "char", label: "!", value: "!", code: "Digit1" },
    { id: "?", kind: "char", label: "?", value: "?", code: "Slash" },
    { id: "#", kind: "char", label: "#", value: "#", code: "Digit3" },
    { id: "$", kind: "char", label: "$", value: "$", code: "Digit4" },
    { id: "%", kind: "char", label: "%", value: "%", code: "Digit5" },
    { id: "^", kind: "char", label: "^", value: "^", code: "Digit6" },
    { id: "&", kind: "char", label: "&", value: "&", code: "Digit7" },
    { id: "*", kind: "char", label: "*", value: "*", code: "Digit8" },
    { id: "(", kind: "char", label: "(", value: "(", code: "Digit9" },
    { id: ")", kind: "char", label: ")", value: ")", code: "Digit0" }
  ],
  [
    { id: "[", kind: "char", label: "[", value: "[", code: "BracketLeft" },
    { id: "]", kind: "char", label: "]", value: "]", code: "BracketRight" },
    { id: "{", kind: "char", label: "{", value: "{", code: "BracketLeft" },
    { id: "}", kind: "char", label: "}", value: "}", code: "BracketRight" },
    { id: "|", kind: "char", label: "|", value: "|", code: "Backslash" },
    { id: "\\", kind: "char", label: "\\", value: "\\", code: "Backslash" },
    { id: "~", kind: "char", label: "~", value: "~", code: "Backquote" },
    { id: "'", kind: "char", label: "'", value: "'", code: "Quote" },
    { id: '"', kind: "char", label: '"', value: '"', code: "Quote" }
  ],
  [
    { id: "`", kind: "char", label: "`", value: "`", code: "Backquote" },
    { id: "<", kind: "char", label: "<", value: "<", code: "Comma" },
    { id: ">", kind: "char", label: ">", value: ">", code: "Period" },
    { id: "€", kind: "char", label: "€", value: "€", code: "Digit4" },
    { id: "£", kind: "char", label: "£", value: "£", code: "Digit3" },
    { id: "¥", kind: "char", label: "¥", value: "¥", code: "Digit5" },
    { id: "°", kind: "char", label: "°", value: "°", code: "IntlBackslash" }
  ]
];

const SPECIAL_KEYS: Record<string, OskKey> = {
  escape: { id: "escape", kind: "escape", label: "Esc", value: "Escape", code: "Escape" },
  backspace: { id: "backspace", kind: "backspace", label: "⌫", value: "Backspace", code: "Backspace", wide: true },
  enter: { id: "enter", kind: "enter", label: "Enter", value: "Enter", code: "Enter", wide: true },
  tab: { id: "tab", kind: "tab", label: "Tab", value: "Tab", code: "Tab" },
  shift: { id: "shift", kind: "shift", label: "Shift", value: "Shift", code: "ShiftLeft", wide: true },
  ctrl: { id: "ctrl", kind: "ctrl", label: "Ctrl", value: "Control", code: "ControlLeft" },
  space: { id: "space", kind: "space", label: "Space", value: " ", code: "Space", wide: true },
  arrowUp: { id: "arrow-up", kind: "arrow", label: "↑", value: "ArrowUp", code: "ArrowUp" },
  arrowDown: { id: "arrow-down", kind: "arrow", label: "↓", value: "ArrowDown", code: "ArrowDown" },
  arrowLeft: { id: "arrow-left", kind: "arrow", label: "←", value: "ArrowLeft", code: "ArrowLeft" },
  arrowRight: { id: "arrow-right", kind: "arrow", label: "→", value: "ArrowRight", code: "ArrowRight" }
};

// Held down, these keys repeat like a hardware keyboard.
const REPEATING_KEY_IDS = new Set(["backspace", "arrow-up", "arrow-down", "arrow-left", "arrow-right"]);
const KEY_REPEAT_DELAY_MS = 450;
const KEY_REPEAT_INTERVAL_MS = 60;

type PanelPosition = {
  left: number;
  top: number;
  ready: boolean;
};

function readStoredPosition(): PanelPosition | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = getSpaceRuntime().platform.localStorage.getItem(OSK_POSITION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PanelPosition>;
    if (!Number.isFinite(parsed.left) || !Number.isFinite(parsed.top)) return null;
    return { left: parsed.left as number, top: parsed.top as number, ready: true };
  } catch {
    return null;
  }
}

function persistPosition(position: { left: number; top: number }) {
  try {
    getSpaceRuntime().platform.localStorage.setItem(OSK_POSITION_STORAGE_KEY, JSON.stringify({ left: position.left, top: position.top }));
    saveUserSettingDebounced("osk", { position: { left: position.left, top: position.top } });
  } catch {
    // Position persistence is best effort only.
  }
}

function readStoredScale(): number {
  if (typeof window === "undefined") return OSK_SCALE_DEFAULT;
  try {
    const raw = getSpaceRuntime().platform.localStorage.getItem(OSK_SCALE_STORAGE_KEY);
    if (!raw) return OSK_SCALE_DEFAULT;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return OSK_SCALE_DEFAULT;
    return Math.min(OSK_SCALE_MAX, Math.max(OSK_SCALE_MIN, parsed));
  } catch {
    return OSK_SCALE_DEFAULT;
  }
}

function persistScale(scale: number) {
  try {
    getSpaceRuntime().platform.localStorage.setItem(OSK_SCALE_STORAGE_KEY, String(scale));
    saveUserSettingDebounced("osk", { scale });
  } catch {
    // Scale persistence is best effort only.
  }
}

function readStoredLang(): OskLanguage {
  if (typeof window === "undefined") return "en";
  try {
    const raw = getSpaceRuntime().platform.localStorage.getItem(OSK_LANG_STORAGE_KEY);
    return raw === "el" ? "el" : "en";
  } catch {
    return "en";
  }
}

function persistLang(lang: OskLanguage) {
  try {
    getSpaceRuntime().platform.localStorage.setItem(OSK_LANG_STORAGE_KEY, lang);
    saveUserSettingDebounced("osk", { lang });
  } catch {
    // Language persistence is best effort only.
  }
}

function readStoredAutocomplete(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const raw = getSpaceRuntime().platform.localStorage.getItem(OSK_AUTOCOMPLETE_STORAGE_KEY);
    return raw === "true";
  } catch {
    return false;
  }
}

function persistAutocomplete(enabled: boolean) {
  try {
    getSpaceRuntime().platform.localStorage.setItem(OSK_AUTOCOMPLETE_STORAGE_KEY, String(enabled));
    saveUserSettingDebounced("osk", { autocomplete: enabled });
  } catch {
    // Autocomplete persistence is best effort only.
  }
}

function isEditableElement(element: Element | null): boolean {
  return Boolean(
    element &&
    (element instanceof HTMLInputElement ||
      element instanceof HTMLTextAreaElement ||
      (element instanceof HTMLElement && element.isContentEditable))
  );
}

function dispatchKeyEvent(target: Element, type: "keydown" | "keyup" | "keypress", init: KeyboardEventInit) {
  target.dispatchEvent(new KeyboardEvent(type, { bubbles: true, cancelable: true, composed: true, ...init }));
}

function resolveKeyboardInput(oskKey: OskKey, shiftHeld: boolean, ctrlHeld = false): OnScreenKeyboardInput {
  // Ctrl + a letter key (by its physical code, so the Greek layout works too) sends the control character.
  // format: keyboard-layout
  const ctrlLetter = ctrlHeld ? /^Key([A-Z])$/.exec(oskKey.code)?.[1]?.toLowerCase() : undefined;
  if (ctrlLetter) {
    return { key: ctrlLetter, code: oskKey.code, shiftKey: false, ctrlKey: true, text: null, terminalData: String.fromCharCode(ctrlLetter.charCodeAt(0) - 96) };
  }
  let key = oskKey.value;
  if (oskKey.id === "space") key = " ";
  if (shiftHeld && oskKey.kind === "char" && oskKey.id.length === 1) {
    key = SHIFTED_SYMBOLS[oskKey.id] ?? key.toUpperCase();
  }

  const terminalData = (() => {
    switch (oskKey.id) {
      case "escape": return "\u001b";
      case "backspace": return "\u007f";
      case "enter": return "\r";
      case "tab": return "\t";
      case "arrow-up": return "\u001b[A";
      case "arrow-down": return "\u001b[B";
      case "arrow-left": return "\u001b[D";
      case "arrow-right": return "\u001b[C";
      default: return key;
    }
  })();

  return {
    key,
    code: oskKey.code,
    shiftKey: shiftHeld,
    text: oskKey.kind === "char" || oskKey.kind === "space" ? key : null,
    terminalData
  };
}

function sendKeyToFocusedElement(oskKey: OskKey, input: OnScreenKeyboardInput) {
  const target = document.activeElement;
  if (!target || !(target instanceof HTMLElement)) return;

  const isEditable = isEditableElement(target);
  if (isEditable && !input.ctrlKey && (oskKey.id === "space" || oskKey.kind === "char")) {
    const beforeInput = new InputEvent("beforeinput", {
      bubbles: true,
      cancelable: true,
      composed: true,
      inputType: "insertText",
      data: input.key
    });
    const handled = target.dispatchEvent(beforeInput);
    if (!handled || !beforeInput.defaultPrevented) {
      if (typeof document.execCommand === "function") {
        document.execCommand("insertText", false, input.key);
      }
    }
    return;
  }

  const eventInit = { key: input.key, code: input.code, shiftKey: input.shiftKey, ctrlKey: Boolean(input.ctrlKey) };
  dispatchKeyEvent(target, "keydown", eventInit);
  dispatchKeyEvent(target, "keypress", eventInit);
  dispatchKeyEvent(target, "keyup", eventInit);
}

export function sendTextToInputOrFocused(
  text: string,
  onInput?: (input: OnScreenKeyboardInput) => boolean,
  submitEnter = false
) {
  const input: OnScreenKeyboardInput = {
    key: text,
    code: "Text",
    shiftKey: false,
    text,
    terminalData: text
  };
  const handled = onInput?.(input);

  if (!handled) {
    const target = document.activeElement;
    if (target && target instanceof HTMLElement && isEditableElement(target)) {
      const beforeInput = new InputEvent("beforeinput", {
        bubbles: true,
        cancelable: true,
        composed: true,
        inputType: "insertText",
        data: text
      });
      const inputHandled = target.dispatchEvent(beforeInput);
      if (!inputHandled || !beforeInput.defaultPrevented) {
        let inserted = false;
        try {
          if (typeof document.execCommand === "function") {
            inserted = document.execCommand("insertText", false, text);
          }
        } catch {
          inserted = false;
        }
        if (!inserted && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) {
          const start = target.selectionStart ?? target.value.length;
          const end = target.selectionEnd ?? target.value.length;
          target.setRangeText(text, start, end, "end");
          target.dispatchEvent(new Event("input", { bubbles: true }));
        }
      }
    }
  }

  if (submitEnter) {
    const enterInput: OnScreenKeyboardInput = {
      key: "Enter",
      code: "Enter",
      shiftKey: false,
      text: null,
      terminalData: "\r"
    };
    if (onInput?.(enterInput)) return;
    if (SPECIAL_KEYS.enter) {
      sendKeyToFocusedElement(SPECIAL_KEYS.enter, enterInput);
    }
  }
}

export function OnScreenKeyboard({
  mobile,
  open,
  onInput,
  onShortcut,
  onOpenChange,
  roomTheme,
  defaultShowShortcuts = false,
  defaultAutocomplete,
  portalTarget
}: {
  mobile: boolean;
  open: boolean;
  onInput?: (input: OnScreenKeyboardInput) => boolean;
  onShortcut?: (command: OskCliCommand) => boolean;
  onOpenChange: (open: boolean) => void;
  roomTheme: RoomTheme;
  defaultShowShortcuts?: boolean;
  defaultAutocomplete?: boolean;
  portalTarget?: HTMLElement | null;
}) {
  const panelRef = useRef<HTMLElement | null>(null);
  useMenuWheel(panelRef, ".osk-chip", open);
  const dragRef = useRef<{ startX: number; startY: number; originLeft: number; originTop: number; moved: boolean } | null>(null);
  const latestPositionRef = useRef<{ left: number; top: number } | null>(null);
  const [shiftHeld, setShiftHeld] = useState(false);
  const [ctrlHeld, setCtrlHeld] = useState(false);
  const [symbolLayer, setSymbolLayer] = useState(false);
  const [shortcutsVisible, setShortcutsVisible] = useState(defaultShowShortcuts);
  const [autocompleteEnabled, setAutocompleteEnabled] = useState<boolean>(() => defaultAutocomplete ?? readStoredAutocomplete());
  const [wordBuffer, setWordBuffer] = useState<string>("");
  const [scale, setScale] = useState<number>(() => readStoredScale());
  const [lang, setLang] = useState<OskLanguage>(() => readStoredLang());
  const [position, setPosition] = useState<PanelPosition>(() => readStoredPosition() ?? { left: VIEWPORT_MARGIN_PX, top: VIEWPORT_MARGIN_PX, ready: false });

  const toggleShortcuts = useCallback(() => {
    setShortcutsVisible((current) => !current);
  }, []);

  const toggleAutocomplete = useCallback(() => {
    setAutocompleteEnabled((current) => {
      const next = !current;
      persistAutocomplete(next);
      return next;
    });
  }, []);

  useEffect(() => {
    if (!open) {
      setShortcutsVisible(defaultShowShortcuts);
      setWordBuffer("");
    }
  }, [open, defaultShowShortcuts]);

  useEffect(() => {
    setWordBuffer("");
  }, [lang]);

  const applySuggestion = useCallback((suggestion: string) => {
    if (!suggestion) return;
    const current = wordBuffer;
    const textToInsert = suggestion + " ";

    if (current && suggestion.toLowerCase().startsWith(current.toLowerCase())) {
      const suffix = suggestion.slice(current.length) + " ";
      sendTextToInputOrFocused(suffix, onInput);
    } else {
      const target = typeof document !== "undefined" ? document.activeElement : null;
      if (target && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) && current) {
        const end = target.selectionStart ?? target.value.length;
        const start = Math.max(0, end - current.length);
        target.setRangeText(textToInsert, start, end, "end");
        target.dispatchEvent(new Event("input", { bubbles: true }));
      } else {
        const backspaces = current ? "\u007f".repeat(current.length) : "";
        sendTextToInputOrFocused(backspaces + textToInsert, onInput);
      }
    }
    setWordBuffer("");
  }, [wordBuffer, onInput]);

  const suggestions = autocompleteEnabled ? getAutocompleteSuggestions(wordBuffer, lang, 3) : [];

  const voiceInput = useOptionalVoiceInput();
  const voiceOwnerId = "osk-keyboard";
  const isVoiceOwned = Boolean(voiceInput && voiceInput.ownerId === voiceOwnerId);
  const voiceActive = Boolean(isVoiceOwned && voiceInput?.status === "recording");
  const voiceDisabled = Boolean(voiceInput && voiceInput.status !== "idle" && !isVoiceOwned);

  const toggleVoiceCapture = useCallback(() => {
    if (!voiceInput) return;
    if (voiceInput.ownerId === voiceOwnerId && (voiceInput.status === "recording" || voiceInput.status === "connecting")) {
      voiceInput.stop(voiceOwnerId);
      return;
    }
    void voiceInput.start({
      id: voiceOwnerId,
      onTranscriptComplete: (transcript) => {
        const text = transcript.trim();
        if (!text) return;
        sendTextToInputOrFocused(text, onInput);
      }
    });
  }, [voiceInput, onInput]);

  useEffect(() => {
    if (!open && isVoiceOwned) {
      voiceInput?.cancel(voiceOwnerId);
    }
  }, [open, isVoiceOwned, voiceInput]);

  const handleShortcutClick = useCallback((cmd: OskCliCommand) => {
    if (onShortcut?.(cmd)) return;
    if (!cmd.action) sendTextToInputOrFocused(cmd.text, onInput, Boolean(cmd.enter));
  }, [onInput, onShortcut]);

  const voiceStatusText = (() => {
    if (!voiceInput || voiceInput.ownerId !== voiceOwnerId) return null;
    if (voiceInput.status === "connecting") return "Connecting microphone...";
    if (voiceInput.status === "transcribing") return "Transcribing voice...";
    if (voiceInput.status === "recording") {
      return voiceInput.preview ? `"${voiceInput.preview}"` : "Listening... Tap mic when done";
    }
    return null;
  })();

  useEffect(() => {
    if (!open || portalTarget) return;
    const panel = panelRef.current;
    if (!panel) return;
    const rect = panel.getBoundingClientRect();
    setPosition((current) => {
      if (current.ready) return current;
      const width = rect.width || DEFAULT_PANEL_WIDTH_PX;
      const height = rect.height || DEFAULT_PANEL_HEIGHT_PX;
      const railPosition = !mobile ? railPopoverPosition(document.querySelector<HTMLButtonElement>('.room-toolbar-floating-controls button[aria-label="On-screen keyboard"]'), width) : null;
      if (railPosition) return { left: railPosition.left, top: Math.max(VIEWPORT_MARGIN_PX, window.innerHeight - railPosition.bottom - height), ready: true };
      const left = Math.max(VIEWPORT_MARGIN_PX, Math.min(window.innerWidth - width - VIEWPORT_MARGIN_PX, (window.innerWidth - width) / 2));
      const top = Math.max(VIEWPORT_MARGIN_PX, Math.min(window.innerHeight - height - VIEWPORT_MARGIN_PX, window.innerHeight - height - 96));
      return { left, top, ready: true };
    });
  }, [open, portalTarget]);

  useEffect(() => {
    persistScale(scale);
  }, [scale]);

  useEffect(() => {
    persistLang(lang);
  }, [lang]);

  useEffect(() => {
    if (!open || portalTarget) return;
    if (typeof document === "undefined") return;

    document.documentElement.classList.add("space-osk-open");

    const metaViewport = document.querySelector('meta[name="viewport"]');
    const originalViewportContent = metaViewport?.getAttribute("content") ?? null;
    if (metaViewport) {
      metaViewport.setAttribute(
        "content",
        "width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover, interactive-widget=resizes-content"
      );
    }

    const preventGesture = (event: Event) => {
      event.preventDefault();
    };

    let lastNonButtonTouchEnd = 0;
    const handleTouchEnd = (event: TouchEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.closest("button") ||
          target.closest("input") ||
          target.closest("textarea") ||
          target.isContentEditable)
      ) {
        return;
      }
      const now = Date.now();
      if (now - lastNonButtonTouchEnd <= 300) {
        event.preventDefault();
      }
      lastNonButtonTouchEnd = now;
    };

    window.addEventListener("gesturestart", preventGesture, { passive: false });
    window.addEventListener("gesturechange", preventGesture, { passive: false });
    document.addEventListener("touchend", handleTouchEnd, { passive: false });

    return () => {
      document.documentElement.classList.remove("space-osk-open");
      if (metaViewport && originalViewportContent !== null) {
        metaViewport.setAttribute("content", originalViewportContent);
      }
      window.removeEventListener("gesturestart", preventGesture);
      window.removeEventListener("gesturechange", preventGesture);
      document.removeEventListener("touchend", handleTouchEnd);
    };
  }, [portalTarget, open]);

  // On a phone a keyboard in the lower half reserves the board below its top edge, so the pane's prompt stays visible above it.
  useEffect(() => {
    if (!open || !mobile || portalTarget) return;
    const panel = panelRef.current;
    if (!panel) return;
    const root = document.documentElement;
    const update = () => {
      const rect = panel.getBoundingClientRect();
      const boardBottom = document.querySelector(".space-shell .board")?.getBoundingClientRect().bottom ?? window.innerHeight;
      const inset = rect.top > window.innerHeight / 2 ? Math.max(0, Math.round(boardBottom - rect.top)) : 0;
      root.style.setProperty("--osk-sheet-inset", `${inset}px`);
    };
    update();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(update) : null;
    observer?.observe(panel);
    window.addEventListener("resize", update);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
      root.style.removeProperty("--osk-sheet-inset");
    };
  }, [open, mobile, portalTarget, position.top, scale]);

  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    if (!panel) return;
    const rect = panel.getBoundingClientRect();
    const nextLeft = Math.max(VIEWPORT_MARGIN_PX, Math.min(window.innerWidth - rect.width - VIEWPORT_MARGIN_PX, position.left));
    const nextTop = Math.max(VIEWPORT_MARGIN_PX, Math.min(window.innerHeight - rect.height - VIEWPORT_MARGIN_PX, position.top));
    if (nextLeft !== position.left || nextTop !== position.top) {
      setPosition({ left: nextLeft, top: nextTop, ready: true });
      persistPosition({ left: nextLeft, top: nextTop });
    }
  }, [open, scale, position.left, position.top]);

  const handleDragStart = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const panel = panelRef.current;
    if (!panel) return;
    const rect = panel.getBoundingClientRect();
    dragRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      originLeft: rect.left,
      originTop: rect.top,
      moved: false
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }, []);

  const handleDragMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const panel = panelRef.current;
    if (!drag || !panel) return;
    const deltaX = event.clientX - drag.startX;
    const deltaY = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(deltaX, deltaY) > MAX_DRAG_DISTANCE_PX) {
      drag.moved = true;
    }
    if (!drag.moved) return;
    const rect = panel.getBoundingClientRect();
    const nextLeft = Math.max(VIEWPORT_MARGIN_PX, Math.min(window.innerWidth - rect.width - VIEWPORT_MARGIN_PX, drag.originLeft + deltaX));
    const nextTop = Math.max(VIEWPORT_MARGIN_PX, Math.min(window.innerHeight - rect.height - VIEWPORT_MARGIN_PX, drag.originTop + deltaY));
    latestPositionRef.current = { left: nextLeft, top: nextTop };
    setPosition({ left: nextLeft, top: nextTop, ready: true });
  }, []);

  const handleDragEnd = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    if (drag.moved && latestPositionRef.current) {
      persistPosition(latestPositionRef.current);
    }
    dragRef.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  }, []);

  const handleKeyPress = useCallback((oskKey: OskKey) => {
    if (oskKey.id === "shift") {
      setShiftHeld((current) => !current);
      return;
    }
    if (oskKey.id === "ctrl") {
      setCtrlHeld((current) => !current);
      return;
    }

    if (oskKey.kind === "char") {
      const ch = oskKey.value;
      if (/^[\p{L}\p{N}_/-]$/u.test(ch)) {
        setWordBuffer((prev) => prev + ch);
      } else {
        setWordBuffer("");
      }
    } else if (oskKey.kind === "backspace") {
      setWordBuffer((prev) => prev.slice(0, -1));
    } else if (oskKey.kind === "space" || oskKey.kind === "enter" || oskKey.kind === "escape") {
      setWordBuffer("");
    }

    const input = resolveKeyboardInput(oskKey, shiftHeld, ctrlHeld);
    if (ctrlHeld) {
      setCtrlHeld(false);
      setWordBuffer("");
    }
    if (onInput?.(input)) return;
    sendKeyToFocusedElement(oskKey, input);
  }, [onInput, shiftHeld, ctrlHeld]);

  const handleKeyPressRef = useRef(handleKeyPress);
  handleKeyPressRef.current = handleKeyPress;
  const repeatRef = useRef<{ timer: ReturnType<typeof setTimeout> | null; interval: ReturnType<typeof setInterval> | null; repeated: boolean }>({ timer: null, interval: null, repeated: false });
  const stopKeyRepeat = useCallback(() => {
    const repeat = repeatRef.current;
    if (repeat.timer) clearTimeout(repeat.timer);
    if (repeat.interval) clearInterval(repeat.interval);
    repeat.timer = null;
    repeat.interval = null;
  }, []);
  const startKeyRepeat = useCallback((oskKey: OskKey) => {
    stopKeyRepeat();
    repeatRef.current.repeated = false;
    if (!REPEATING_KEY_IDS.has(oskKey.id)) return;
    repeatRef.current.timer = setTimeout(() => {
      repeatRef.current.repeated = true;
      handleKeyPressRef.current(oskKey);
      repeatRef.current.interval = setInterval(() => handleKeyPressRef.current(oskKey), KEY_REPEAT_INTERVAL_MS);
    }, KEY_REPEAT_DELAY_MS);
  }, [stopKeyRepeat]);
  useEffect(() => stopKeyRepeat, [open, stopKeyRepeat]);

  const changeScale = useCallback((delta: number) => {
    setScale((current) => Math.round((Math.min(OSK_SCALE_MAX, Math.max(OSK_SCALE_MIN, current + delta))) * 100) / 100);
  }, []);

  const toggleLang = useCallback(() => {
    setLang((current) => (current === "en" ? "el" : "en"));
  }, []);

  const toggleSymbolLayer = useCallback(() => {
    setShiftHeld(false);
    setSymbolLayer((current) => !current);
  }, []);

  const panelStyle: CSSProperties = portalTarget ? {} : mobile
    ? {
        left: `${position.left}px`,
        top: `${position.top}px`,
        visibility: position.ready ? "visible" : "hidden",
        "--osk-mobile-scale": scale
      } as CSSProperties
    : {
        left: `${position.left}px`,
        top: `${position.top}px`,
        visibility: position.ready ? "visible" : "hidden",
        transform: `scale(${scale})`,
        transformOrigin: "top left"
      };

  const letterRows = getLetterRows(lang);
  const activeRows = symbolLayer ? SYMBOL_ROWS : letterRows;

  const rows: OskKey[][] = [
    [SPECIAL_KEYS.escape!, ...activeRows[0]!, SPECIAL_KEYS.backspace!],
    [SPECIAL_KEYS.ctrl!, ...activeRows[1]!, SPECIAL_KEYS.enter!],
    [SPECIAL_KEYS.shift!, ...activeRows[2]!, SPECIAL_KEYS.tab!],
    [...activeRows[3]!, SPECIAL_KEYS.space!, SPECIAL_KEYS.arrowLeft!, SPECIAL_KEYS.arrowUp!, SPECIAL_KEYS.arrowDown!, SPECIAL_KEYS.arrowRight!]
  ];

  const panel = open ? (
    <section
      ref={panelRef}
      id={OSK_PANEL_ID}
      className={mobile ? "osk-panel osk-sheet osk-theme" : "osk-panel osk-popover osk-theme"}
      data-room-theme={roomTheme}
      role="dialog"
      aria-modal={undefined}
      aria-label="On-screen keyboard"
      style={panelStyle}
      onClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.preventDefault()}
    >
      <div className="osk-header">
        <div
          className="osk-drag-handle"
          role="button"
          tabIndex={0}
          aria-label="Move on-screen keyboard"
          onPointerDown={portalTarget ? undefined : handleDragStart}
          onPointerMove={handleDragMove}
          onPointerUp={handleDragEnd}
          onPointerCancel={handleDragEnd}
        >
          <Keyboard aria-hidden="true" />
          <span>On-screen keyboard</span>
        </div>
        <div className="osk-controls">
          <VoiceInputButton
            label="on-screen keyboard"
            active={voiceActive}
            disabled={!voiceInput || voiceDisabled}
            onClick={toggleVoiceCapture}
            onPrewarm={voiceInput?.prewarm}
          />
          <div className="osk-size-controls" role="group" aria-label="Keyboard size">
            <button
              type="button"
              className="osk-size-btn"
              aria-label="Smaller keyboard"
              onClick={() => changeScale(-OSK_SCALE_STEP)}
            >
              −
            </button>
            <button
              type="button"
              className="osk-size-btn"
              aria-label="Larger keyboard"
              onClick={() => changeScale(OSK_SCALE_STEP)}
            >
              +
            </button>
          </div>
          <button
            type="button"
            className="osk-shortcuts-btn"
            aria-label={shortcutsVisible ? "Hide CLI shortcuts" : "Show CLI shortcuts"}
            aria-pressed={shortcutsVisible}
            title={shortcutsVisible ? "Hide CLI shortcuts" : "Show CLI shortcuts"}
            onClick={toggleShortcuts}
          >
            <Zap aria-hidden="true" />
          </button>
          <button
            type="button"
            className="osk-autocomplete-btn"
            aria-label={autocompleteEnabled ? "Disable word autocompletion" : "Enable word autocompletion"}
            aria-pressed={autocompleteEnabled}
            title={autocompleteEnabled ? "Disable word autocompletion" : "Enable word autocompletion"}
            onClick={toggleAutocomplete}
          >
            <Sparkles aria-hidden="true" />
          </button>
          <button
            type="button"
            className="osk-symbol-btn"
            aria-label={symbolLayer ? "Switch to letters" : "Switch to symbols"}
            aria-pressed={symbolLayer}
            onClick={toggleSymbolLayer}
          >
            {symbolLayer ? "ABC" : "?123"}
          </button>
          <button
            type="button"
            className="osk-lang-btn"
            aria-label="Switch keyboard language"
            onClick={toggleLang}
          >
            {lang === "en" ? "ΕΛ" : "EN"}
          </button>
        </div>
        <button
          type="button"
          className="osk-close"
          aria-label="Close on-screen keyboard"
          onClick={() => onOpenChange(false)}
        >
          <X aria-hidden="true" />
        </button>
      </div>
      {voiceStatusText ? (
        <div className="osk-voice-status" role="status" aria-live="polite">
          <span className="osk-voice-dot" aria-hidden="true" />
          <span className="osk-voice-text">{voiceStatusText}</span>
        </div>
      ) : null}
      {shortcutsVisible ? <div className="osk-shortcuts-bar" role="toolbar" aria-label="CLI shortcuts">
        {OSK_CLI_COMMANDS.filter(({ id }) => cliShortcutOnThisInstall(id)).map((cmd) => (
          <button
            key={cmd.id}
            type="button"
            className="osk-chip"
            data-shortcut={cmd.id}
            data-enter={cmd.enter ? "true" : undefined}
            onClick={() => handleShortcutClick(cmd)}
            title={cmd.action === "scroll_top" || cmd.action === "scroll_bottom" ? cmd.label : cmd.action ? `Change ${cmd.label.toLowerCase()} for the active pane` : cmd.enter ? `Run "${cmd.text}"` : `Insert ${cmd.label}`}
          >
            {cmd.label}
          </button>
        ))}
      </div> : null}
      {autocompleteEnabled && suggestions.length > 0 ? (
        <div className="osk-autocomplete-bar" role="toolbar" aria-label="Word suggestions">
          {suggestions.map((suggestion, index) => (
            <button
              key={suggestion}
              type="button"
              className={`osk-autocomplete-chip${index === 0 ? " is-primary" : ""}`}
              data-suggestion={suggestion}
              onClick={() => applySuggestion(suggestion)}
            >
              {suggestion}
            </button>
          ))}
        </div>
      ) : null}
      <div className="osk-keys" aria-label="Keyboard keys">
        {rows.map((row, rowIndex) => (
          <div className="osk-row" role="row" aria-label={`Keyboard row ${rowIndex + 1}`} key={rowIndex}>
            {row.map((oskKey) => {
              const label = shiftHeld && oskKey.kind === "char" && oskKey.id.length === 1
                ? SHIFTED_SYMBOLS[oskKey.id] ?? oskKey.label.toUpperCase()
                : oskKey.label;
              return (
                <button
                  key={oskKey.id}
                  type="button"
                  className={`osk-key${oskKey.wide ? " is-wide" : ""}${(oskKey.id === "shift" && shiftHeld) || (oskKey.id === "ctrl" && ctrlHeld) ? " is-active" : ""}`}
                  data-key={oskKey.id}
                  aria-label={oskKey.id === "space" ? "Space" : oskKey.kind === "char" && label !== oskKey.id ? `${label} (${oskKey.id})` : label}
                  aria-pressed={oskKey.kind === "shift" ? shiftHeld : oskKey.kind === "ctrl" ? ctrlHeld : undefined}
                  onPointerDown={() => startKeyRepeat(oskKey)}
                  onPointerUp={stopKeyRepeat}
                  onPointerCancel={stopKeyRepeat}
                  onPointerLeave={stopKeyRepeat}
                  onClick={() => {
                    // A held key already typed through the repeat; its release click adds nothing.
                    if (repeatRef.current.repeated) {
                      repeatRef.current.repeated = false;
                      return;
                    }
                    handleKeyPress(oskKey);
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </section>
  ) : null;

  return panel
    ? createPortal(
        mobile && !portalTarget ? <div className="osk-sheet-backdrop" onContextMenu={(event) => event.preventDefault()}>{panel}</div> : panel,
        portalTarget ?? document.body
      )
    : null;
}
