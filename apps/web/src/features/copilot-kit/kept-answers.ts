import { useCallback, useEffect, useRef, useState } from "react";

// Operator 22/12: a copilot pane opens at once with its last answers, kept on this device, while the first read runs. Only a display
// copy: nothing is ever saved from it, and any storage failure just means the pane waits for its read as before.

const STORE = "answers";
const KEPT_MS = 14 * 86_400_000;
let opened: Promise<IDBDatabase> | null = null;

function database(): Promise<IDBDatabase> {
  return opened ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("space-copilot-answers", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE).createIndex("at", "at");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onclose = () => { opened = null; };
      resolve(db);
      const old = db.transaction(STORE, "readwrite").objectStore(STORE).index("at").openCursor(IDBKeyRange.upperBound(Date.now() - KEPT_MS));
      old.onsuccess = () => { old.result?.delete(); old.result?.continue(); };
    };
  });
}

export async function keptAnswer<T>(key: string): Promise<T | null> {
  try {
    const request = (await database()).transaction(STORE).objectStore(STORE).get(key);
    return await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve((request.result as { answer: T } | undefined)?.answer ?? null);
      request.onerror = () => reject(request.error);
    });
  } catch { return null; }
}

export async function keepAnswer(key: string, answer: unknown): Promise<void> {
  try { (await database()).transaction(STORE, "readwrite").objectStore(STORE).put({ at: Date.now(), answer }, key); } catch { /* the next open waits for its read */ }
}

/** Sign out: the next person on this device never opens this account's mail or copilots. */
export async function forgetKeptAnswers(): Promise<void> {
  try {
    const transaction = (await database()).transaction(STORE, "readwrite");
    transaction.objectStore(STORE).clear();
    await new Promise<void>((resolve) => { transaction.oncomplete = transaction.onabort = () => resolve(); });
  } catch { /* no storage, nothing kept */ }
}

/** Shows the kept answer until the pane's own read answers. `live` is false while what shows is only the kept copy: settings wait for it. */
export function useKeptAnswer<T>(key: string, enabled: boolean, show: (kept: T) => void): { live: boolean; keep(answer: T): void } {
  const [live, setLive] = useState(false);
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (!enabled || last.current !== null) return;
    let gone = false;
    void keptAnswer<T>(key).then((kept) => { if (kept && !gone && last.current === null) show(kept); });
    return () => { gone = true; };
  }, [enabled, key, show]);
  const keep = useCallback((answer: T) => {
    const json = JSON.stringify(answer);
    if (json === last.current) return;
    last.current = json;
    setLive(true);
    void keepAnswer(key, answer);
  }, [key]);
  return { live, keep };
}
