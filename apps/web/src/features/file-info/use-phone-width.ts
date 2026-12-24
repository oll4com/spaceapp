import { useSyncExternalStore } from "react";

const PHONE_QUERY = "(max-width: 640px)";

/** Whether the window matches a media query; follows rotation and resizing. */
export function useMediaQuery(query: string): boolean {
  const media = () => (typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(query) : null);
  return useSyncExternalStore(
    (notify) => { const list = media(); list?.addEventListener("change", notify); return () => list?.removeEventListener("change", notify); },
    () => media()?.matches ?? false,
    () => false
  );
}

/** True on a phone-sized window. */
export const usePhoneWidth = () => useMediaQuery(PHONE_QUERY);
