import { useSyncExternalStore } from "react";

const PHONE_QUERY = "(max-width: 640px)";
const media = () => (typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(PHONE_QUERY) : null);

/** True on a phone-sized window; follows rotation and resizing. */
export function usePhoneWidth(): boolean {
  return useSyncExternalStore(
    (notify) => { const list = media(); list?.addEventListener("change", notify); return () => list?.removeEventListener("change", notify); },
    () => media()?.matches ?? false,
    () => false
  );
}
