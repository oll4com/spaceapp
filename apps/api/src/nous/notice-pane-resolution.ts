import type { ClipboardItem, Pane, Room, SpaceNotification } from "@space/contracts";
import { isClosedPane, paneIdIn } from "./tool-guards.js";

type Candidate = { room: Room; pane: Pane };
type Bindings = {
  plan(id: string): Promise<ClipboardItem | null>;
  notification(id: string): Promise<SpaceNotification | null>;
  /** Panes with an open plan or open card: the one namesake doing open work is the one meant (metric:tool:space_notify_operator~room). */
  openWorkPanes?(): Promise<Set<string>>;
};

export async function resolveNoticePane(input: {
  args: Record<string, unknown>; candidates: Candidate[];
} & Bindings): Promise<{ target: Candidate | null; bound: boolean }> {
  const bindings = new Set<string>();
  if (typeof input.args.plan === "string") {
    const plan = await input.plan(input.args.plan);
    if (plan?.paneId) bindings.add(plan.paneId);
  }
  const items = Array.isArray(input.args.items) ? input.args.items : [input.args];
  const refs = new Set(items.flatMap((item) => item && typeof item === "object" && typeof item.ref === "string" && item.ref.startsWith("notification:") ? [item.ref as string] : []));
  for (const ref of refs) {
    const card = await input.notification(ref);
    if (card?.paneId) bindings.add(card.paneId);
  }
  // A linked pane wins by id even after moving rooms; conflicting or closed bindings never fall back to a namesake.
  if (bindings.size) {
    const linked = input.candidates.filter(({ pane }) => bindings.has(pane.id));
    return { target: bindings.size === 1 && linked.length === 1 ? linked[0]! : null, bound: true };
  }
  const terminals = input.candidates.filter(({ pane }) => pane.mode === "TERMINAL");
  if (terminals.length === 1) return { target: terminals[0]!, bound: false };
  const open = await input.openWorkPanes?.().catch(() => new Set<string>()) ?? new Set<string>();
  const working = input.candidates.filter(({ pane }) => open.has(pane.id));
  return { target: working.length === 1 ? working[0]! : null, bound: false };
}

export async function openWorkPanes(deps: { plans?: { list?(owner: string, includeCompleted: boolean): Promise<ClipboardItem[]> };
  notifications?: { list(owner: string): Promise<SpaceNotification[]> } }, owner: string): Promise<Set<string>> {
  const plans = deps.plans?.list ? await deps.plans.list(owner, false) : [];
  const cards = (await deps.notifications?.list(owner) ?? []).filter((card) => card.status !== "RESOLVED");
  return new Set([...plans, ...cards].flatMap((item) => item.paneId ? [item.paneId] : []));
}

export async function inferPaneRoom(input: {
  tool: string; args: Record<string, unknown>; rooms(): Promise<Room[]>; listPanes(roomId: string): Promise<Pane[]>;
  matches(pane: Pane, ref: string): boolean;
} & Bindings): Promise<{ args: Record<string, unknown>; problem?: string }> {
  const refs = Array.isArray(input.args.panes) ? input.args.panes : [input.args.pane];
  if (!refs.length || !refs.every((ref): ref is string => typeof ref === "string" && Boolean(ref.trim()))) return { args: input.args };
  const isNotice = input.tool === "space_notify_operator" || input.tool === "space_focus_pane";
  const rooms: Room[] = [];
  const candidates: Candidate[] = [];
  for (const room of await input.rooms().catch(() => [] as Room[])) {
    const panes = await input.listPanes(room.id).catch(() => [] as Pane[]);
    const holds = (ref: string) => panes.some((pane) => paneIdIn(ref) ? pane.id === paneIdIn(ref) : !isClosedPane(pane) && input.matches(pane, ref));
    if (refs.every(holds)) rooms.push(room);
    if (isNotice && typeof input.args.pane === "string") candidates.push(...panes
      .filter((pane) => !isClosedPane(pane) && input.matches(pane, input.args.pane as string)).map((pane) => ({ room, pane })));
  }
  if (candidates.length) {
    const notice = await resolveNoticePane({ ...input, candidates });
    if (notice.bound && !notice.target) return { args: input.args,
      problem: "The plan or card links a closed or different pane, or the bindings conflict. Nothing raised: name the intended room and pane explicitly." };
    if (notice.target) return { args: { ...input.args, room: notice.target.room.id, pane: notice.target.pane.id } };
    if (candidates.length > 1 && rooms.length === 1) return { args: input.args, problem: "More than one pane has that name. Nothing raised: name the intended pane by id." };
  }
  if (rooms.length === 1) return { args: { ...input.args, room: rooms[0]!.id } };
  if (rooms.length > 1) return { args: input.args, problem: `room is required: ${refs.join(", ")} ${refs.length === 1 ? "is" : "are"} open in `
    + `${rooms.map((room) => `${room.name} (${room.id})`).join(", ")}. Nothing done: call it again with room.` };
  return { args: input.args };
}
