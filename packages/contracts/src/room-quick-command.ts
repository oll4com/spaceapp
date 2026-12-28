/** A pane, search or playback action as the room's quick executor takes it. */
export type RoomQuickCommand =
  | { type: "OPEN_PANES"; count: number; mode: "TERMINAL" | "CHAT" | "BROWSER" | "YOUTUBE"; runtimeId?: string }
  | { type: "SEARCH"; query: string; engine: "GOOGLE" | "YOUTUBE"; paneId?: string }
  | { type: "MUSIC"; action: "PLAY" | "PAUSE" | "NEXT" | "PREVIOUS"; target: "AUTO" | "YOUTUBE" };
