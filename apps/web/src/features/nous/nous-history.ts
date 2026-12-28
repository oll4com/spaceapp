import { useCallback, useRef, useState } from "react";
import type { NousAttachment, NousMessage } from "@space/contracts";
import { useKeptData } from "../copilot-kit/kept-answers.js";
import { api } from "../../api.js";
import { useAgentLanguage } from "../ui-language/ui-language.js";
import { keepSame } from "./keep-same.js";

// Operator 31/10 («Questions must never be lost»): the dock keeps the latest page it polls and every page loaded further back.

/**
 * One conversation from the polled latest page and the pages loaded further back, oldest first: the page's copy of a row wins, and rows
 * of one millisecond keep the server's order (a stable sort, an older page before the rows already here).
 */
export function mergeMessages(current: NousMessage[] | null, incoming: NousMessage[], older = false): NousMessage[] {
  // A poll that found nothing new (or only re-sent rows, the server's 10 s `since` overlap) keeps the same array: the dock does not re-render its rows.
  const held = new Map(current?.map((message) => [message.id, message]));
  if (current && incoming.every((message) => JSON.stringify(held.get(message.id)) === JSON.stringify(message))) return current;
  const fresh = new Set(incoming.map((message) => message.id));
  const kept = (current ?? []).filter((message) => !fresh.has(message.id));
  // A box's since poll sends a dismissed busy row only to evict the copy shown.
  return (older ? [...incoming, ...kept] : [...kept, ...incoming]).filter((message) => message.meta?.dismissed !== true).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** The mark only moves forward: a page read before this client's last write never takes it back. */
const later = (current: string | null | undefined, next: string | null) => current && (!next || current > next) ? current : next;

type Page = Awaited<ReturnType<typeof api.nousMessages>>;

export function useNousHistory() {
  const [messages, setMessages] = useState<NousMessage[] | null>(null);
  const [files, setFiles] = useState<Record<string, NousAttachment[]>>({});
  const [hasMore, setHasMore] = useState(false);
  /** The owner's last Clear conversation (the server's mark, null: never): the dock hides the decisions asked before it too. */
  const [clearedAt, setClearedAt] = useState<string | null>(null);
  /** The Conversation's last-read mark, shared by every client (nous_msg:443bb5d5); undefined until the first latest page brings it. */
  const [readUpTo, setReadUpTo] = useState<string | null | undefined>(undefined);
  const shown = useRef<NousMessage[]>([]);
  shown.current = messages ?? [];
  /** A page further back is loaded: its hasMore, not the latest page's, says whether older messages remain. */
  const paged = useRef(false);
  /** Clear conversation: a read that started before it never brings the cleared rows back. */
  const generation = useRef(0);
  /** The last latest page's server cursor, in the agents' language it was read in (another language needs every row's translation again). */
  const cursor = useRef<{ at: string; language: string } | null>(null);
  const language = useAgentLanguage();
  const add = useCallback((page: Page, older = false) => {
    setMessages((current) => mergeMessages(current, page.messages, older));
    setFiles((current) => page.attachments && Object.keys(page.attachments).length ? keepSame({ ...current, ...page.attachments })(current) : current);
  }, []);

  /** The latest page (the dock's poll). */
  const latest = useCallback(async () => {
    const at = generation.current;
    const since = cursor.current?.language === language ? cursor.current.at : undefined;
    const page = await api.nousMessages(since ? { since } : {});
    if (at === generation.current) {
      // An empty page keeps the cursor: the same `since` URL then revalidates to a 304 (PROBLEMS Π4 18/12: 0% before), and nothing is missed.
      cursor.current = !page.cursor ? null : since && !page.messages.length ? cursor.current : { at: page.cursor, language };
      add(page);
      setClearedAt(page.clearedAt ?? null);
      setReadUpTo((current) => later(current, page.readUpTo ?? null));
      if (!paged.current) setHasMore(Boolean(page.hasMore));
    }
    return page;
  }, [add, language]);

  /** One page further back, or as many as it takes to load `target`. */
  const earlier = useCallback(async (target?: string) => {
    const at = generation.current;
    let loaded = shown.current;
    while (!target || !loaded.some((message) => message.id === target)) {
      const oldest = loaded.find((message) => message.kind !== "TOOL");
      const page = await api.nousMessages(oldest ? { before: oldest.id } : { cleared: true });
      if (at !== generation.current) return;
      loaded = mergeMessages(loaded, page.messages, true);
      add(page, true);
      paged.current = true;
      setHasMore(Boolean(page.hasMore));
      if (!target || !page.hasMore) return;
    }
  }, [add]);

  const cleared = useCallback(() => {
    generation.current += 1;
    paged.current = false;
    cursor.current = null;
    setMessages([]);
    setFiles({});
    setHasMore(false);
    // Until the next latest page brings the server's mark.
    setClearedAt(new Date().toISOString());
  }, []);

  /** Reading moved the mark: shown at once, saved for the other clients (the server keeps the later of the two). */
  const markRead = useCallback((at: string) => {
    setReadUpTo((current) => later(current, at));
    api.nousReadMark(at).then((page) => setReadUpTo((current) => later(current, page.readUpTo)), () => undefined);
  }, []);

  // Display only: the server's page and the read mark never start from the kept copy, and pages loaded further back are not kept.
  const kept = useKeptData("conversation", paged.current ? null : messages);
  return { messages: messages ?? kept, files, hasMore, clearedAt, readUpTo, markRead, latest, earlier, cleared };
}
