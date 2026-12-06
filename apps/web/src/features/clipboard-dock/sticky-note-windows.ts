// Sticky note window state, kept out of StickyNoteWindow.tsx so App.js holds only this hook and lazy-loads the windows
// (speed Phase 2 step 3, 21/11).
import { useCallback, useEffect, useRef, useState } from "react";
import type { ClipboardItem, UpdateUserSettingsInput } from "@space/contracts";
import { saveUserSettingDebounced, STICKY_NOTES_CHANGED_EVENT } from "../user-settings/user-settings-manager.js";

export type StickyNoteColor = "yellow" | "green" | "blue" | "pink" | "orange" | "purple";

export const STICKY_NOTE_COLORS: Array<{ id: StickyNoteColor; label: string; swatch: string }> = [
  { id: "yellow", label: "Yellow", swatch: "#fde047" },
  { id: "green", label: "Mint", swatch: "#86efac" },
  { id: "blue", label: "Sky", swatch: "#7dd3fc" },
  { id: "pink", label: "Rose", swatch: "#fda4af" },
  { id: "orange", label: "Amber", swatch: "#fdba74" },
  { id: "purple", label: "Lavender", swatch: "#d8b4fe" }
];

export interface StickyWindowState {
  id: string;
  text: string;
  x: number;
  y: number;
  color?: StickyNoteColor;
  itemId?: string;
  zIndex?: number;
}

const STORAGE_KEY = "space.sticky-notes.windows.v1";

function loadStickyWindows(): StickyWindowState[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as StickyWindowState[]) : [];
  } catch {
    return [];
  }
}

function saveStickyWindows(windows: StickyWindowState[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(windows));
    saveUserSettingDebounced("stickyNotes", windows as unknown as UpdateUserSettingsInput["stickyNotes"]);
  } catch {
    // Storage unavailable
  }
}

export function useStickyNoteWindows() {
  const [windows, setWindows] = useState<StickyWindowState[]>(() => loadStickyWindows());
  // The latest list, typed text included: typing saves it here without a full App render on every key (~60 ms a key, 30/11).
  const latest = useRef(windows);
  const textSync = useRef<number | undefined>(undefined);
  const commit = useCallback((next: StickyWindowState[], render = true) => {
    latest.current = next;
    saveStickyWindows(next);
    window.clearTimeout(textSync.current);
    if (render) setWindows(next);
    // App takes the typed text once typing pauses, so a note that remounts opens with it.
    else textSync.current = window.setTimeout(() => setWindows(latest.current), 1000);
  }, []);

  useEffect(() => {
    const take = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (Array.isArray(detail)) setWindows(latest.current = detail as StickyWindowState[]);
    };
    window.addEventListener(STICKY_NOTES_CHANGED_EVENT, take);
    return () => {
      window.removeEventListener(STICKY_NOTES_CHANGED_EVENT, take);
      window.clearTimeout(textSync.current);
    };
  }, []);

  const bringToFront = useCallback((id: string) => {
    const prev = latest.current;
    const maxZ = prev.reduce((max, w) => Math.max(max, w.zIndex ?? 10), 10);
    const target = prev.find((w) => w.id === id);
    if (!target || (target.zIndex ?? 10) === maxZ) return;
    commit(prev.map((w) => (w.id === id ? { ...w, zIndex: maxZ + 1 } : w)));
  }, [commit]);

  const openNew = useCallback((item?: ClipboardItem | null) => {
    const prev = latest.current;
    // If a sticky note for this item ID is already open, focus it and bring it to front
    if (item?.id) {
      const existing = prev.find((w) => w.itemId === item.id);
      if (existing) {
        const maxZ = prev.reduce((max, w) => Math.max(max, w.zIndex ?? 10), 10);
        commit(prev.map((w) =>
          w.id === existing.id ? { ...w, text: item.text, zIndex: maxZ + 1 } : w
        ));
        return;
      }
    }

    const maxZ = prev.reduce((max, w) => Math.max(max, w.zIndex ?? 10), 10);
    const id = `sticky-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const viewportWidth = typeof window !== "undefined" ? window.innerWidth : 1200;
    const viewportHeight = typeof window !== "undefined" ? window.innerHeight : 800;
    const x = Math.min(Math.max(24, 120 + ((prev.length * 28) % 200)), viewportWidth - 320);
    const y = Math.min(Math.max(64, 100 + ((prev.length * 28) % 180)), viewportHeight - 300);

    const newWin: StickyWindowState = {
      id,
      text: item?.text ?? "",
      x,
      y,
      color: "yellow",
      itemId: item?.id,
      zIndex: maxZ + 1
    };
    commit([...prev, newWin]);
  }, [commit]);

  const closeWindow = useCallback((id: string) => {
    commit(latest.current.filter((w) => w.id !== id));
  }, [commit]);

  const updateWindow = useCallback((id: string, patch: Partial<StickyWindowState>) => {
    commit(latest.current.map((w) => (w.id === id ? { ...w, ...patch } : w)), Object.keys(patch).some((key) => key !== "text"));
  }, [commit]);

  return { windows, openNew, closeWindow, updateWindow, bringToFront };
}
