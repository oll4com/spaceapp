import { useEffect } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Pane } from "@space/contracts";
import { LiveSpaceApp as App } from "../src/live/LiveSpaceApp.js";
import { writeStoredCategoryFilter } from "../src/features/pane-category-color/room-filter.js";
import { deferred, installFetchFixture, setViewport, terminalPanes, workspaceAction } from "./responsive-shell-fixture.js";

// Warm room round trips (Cody's audit 29-30/11): replies, filters, anchors and selection stay with their own room.
// App's presentation contract is tested with a terminal that has completed
// bootstrap and PREFILL. The real terminal's rendering remains a browser gate.
vi.mock("../src/features/terminal-pane/TerminalPane.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/features/terminal-pane/TerminalPane.js")>();
  return { ...actual, TerminalPane: ({ pane, onBootstrapped, onPrefillReadyChange }: {
    pane: Pane; onBootstrapped?: (id: string) => void; onPrefillReadyChange?: (id: string, ready: boolean) => void;
  }) => {
    useEffect(() => {
      onBootstrapped?.(pane.id);
      onPrefillReadyChange?.(pane.id, true);
    }, [pane.id]);
    return <section className="terminal-pane" data-terminal-status="attached" data-terminal-prefill-ready="true"
      data-terminal-loading="false" data-terminal-action-pending="false" data-terminal-has-error="false">
      <div className="terminal-xterm" data-terminal-pending-prefill-events="0" data-terminal-pending-prefill-bytes="0">
        <div className="xterm-screen" />
      </div>
    </section>;
  }};
});

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  localStorage.setItem("space.uiTheme.v1", "modern");
  localStorage.setItem("space.warmRoom.enabled.v1", "true");
  window.history.replaceState({}, "", "/");
  setViewport(1440, 900);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const roomA = "room:alpha";
const roomB = "room:beta";
const rooms = [{id:roomA, name:"Alpha"}, {id:roomB, name:"Beta"}];
const paneIdsIn = (layer: HTMLElement) => [...layer.querySelectorAll<HTMLElement>("[data-space-pane-id]")].map(p => p.dataset.spacePaneId);
const layerFor = (view: HTMLElement, id: string) => view.querySelector<HTMLElement>('[data-room-runtime-id="' + id + '"]');
async function open(view: HTMLElement, room: string, name: string) {
  fireEvent.click(await screen.findByRole("button", {name:"Open " + name}));
  await waitFor(() => expect(layerFor(view, room)?.dataset.presentationState).toBe("displayed"));
  return layerFor(view, room)!;
}

it("keeps Beta's terminals in Beta when Alpha's layout request completes on return to Beta", async () => {
  const gate = deferred<void>();
  const a = terminalPanes(roomA,2);
  const b = terminalPanes(roomB,2);
  const fixture = installFetchFixture({rooms, panesByRoom:{[roomA]:a, [roomB]:b}, paneLayoutDeferred:gate.promise});
  const {container} = render(<App/>);
  try {
    await waitFor(() => expect(layerFor(container,roomA)?.dataset.terminalPrefillReady).toBe("true"));
    const beta = await open(container,roomB,"Beta");
    await waitFor(() => expect(beta.dataset.terminalPrefillReady).toBe("true"));
    await open(container,roomA,"Alpha");
    fireEvent.click(await workspaceAction("Pane layout"));
    fireEvent.click(await screen.findByRole("menuitemradio", {name: /Fullscreen, 2 visible panes/}));
    await waitFor(() => expect(fixture.requests.some(r => r.url === "/api/rooms/room%3Aalpha/pane-layout" && r.method === "PUT")).toBe(true));
    await open(container,roomB,"Beta");
    const expected = b.map(p=>p.id);
    expect(paneIdsIn(beta)).toEqual(expected);
    const nodes = [...beta.querySelectorAll(".xterm-screen")];
    await act(async () => { gate.resolve(); await new Promise(resolve=>setTimeout(resolve,80)); });
    const idsAfter = paneIdsIn(beta);
    const kept = nodes.filter(n=>beta.contains(n)).length;
    expect(idsAfter).toEqual(expected);
    expect(kept).toBe(2);
  } finally { gate.resolve(); }
});

it("displays the matching colored pane on warm return even when a different color is maximized", async () => {
  const a = terminalPanes(roomA,2,0).map((p,i) => ({...p,categoryColor:i === 0 ? "blue" as const : "red" as const}));
  const b = terminalPanes(roomB,1);
  writeStoredCategoryFilter(roomA,"red");
  installFetchFixture({rooms,panesByRoom:{[roomA]:a,[roomB]:b}});
  const {container} = render(<App/>);
  await waitFor(() => expect(layerFor(container,roomA)?.querySelector('[data-space-pane-id="' + a[1]!.id + '"]')).toBeTruthy());
  await open(container,roomB,"Beta");
  const alpha = await open(container,roomA,"Alpha");
  const matchingCard = alpha.querySelector<HTMLElement>('[data-space-pane-id="' + a[1]!.id + '"]')!;
  expect(matchingCard).toBeTruthy();
  const visible = alpha.querySelectorAll('[data-space-pane-id][data-shell-visible="true"]').length;
  expect(visible).toBe(1);
  expect(matchingCard.dataset.shellVisible).toBe("true");
});

it("keeps the explicitly chosen grid position across a warm round trip after reorder has settled", async () => {
  const a = terminalPanes(roomA,4);
  const b = terminalPanes(roomB,4);
  const fixture = installFetchFixture({rooms:rooms.map(r=>({...r,paneLayoutColumns:3})),panesByRoom:{[roomA]:a,[roomB]:b}});
  const {container} = render(<App/>);
  const cardFor = () => layerFor(container,roomA)!.querySelector<HTMLElement>('[data-space-pane-id="' + a[3]!.id + '"]')!;
  await waitFor(() => expect(cardFor()?.dataset.gridColumnStart).toBe("1"));
  await open(container,roomB,"Beta");
  await open(container,roomA,"Alpha");
  const title = cardFor().querySelector<HTMLElement>(".pane-title-text")!;
  fireEvent.dragStart(title);
  const target = await waitFor(() => {
    const slot = [...layerFor(container,roomA)!.querySelectorAll<HTMLElement>(".pane-grid-drop-slot")].find(s => s.style.gridColumn === "3" && s.style.gridRow === "2");
    expect(slot).toBeTruthy();
    return slot!;
  });
  fireEvent.drop(target);
  await waitFor(() => expect(fixture.requests.some(r => r.method === "POST" && r.url === "/api/rooms/room%3Aalpha/panes/reorder")).toBe(true));
  await act(async () => {await new Promise(resolve=>setTimeout(resolve,70));});
  const dropped = cardFor().dataset.gridColumnStart;
  expect(dropped).toBe("3");
  await open(container,roomB,"Beta");
  await open(container,roomA,"Alpha");
  const returned = cardFor().dataset.gridColumnStart;
  expect(returned).toBe(dropped);
});

it("preserves the mobile selection when pane data refreshes for a pane minimized on desktop", async () => {
  setViewport(390,844);
  const a = terminalPanes(roomA,2).map((p,i)=>({...p,isMinimized:i===0}));
  const fixture = installFetchFixture({rooms:[rooms[0]!],panesByRoom:{[roomA]:a}});
  const {container} = render(<App/>);
  const shown = () => layerFor(container,roomA)?.querySelector<HTMLElement>('[data-space-pane-id][data-shell-visible="true"]');
  await waitFor(()=>expect(shown()?.dataset.spacePaneId).toBe(a[1]!.id));
  const title = shown()!.querySelector<HTMLElement>(".pane-title-block")!;
  fireEvent.touchStart(title,{touches:[{clientX:200,clientY:100}]});
  fireEvent.touchEnd(title,{changedTouches:[{clientX:100,clientY:100}]});
  await waitFor(()=>expect(shown()?.dataset.spacePaneId).toBe(a[0]!.id));
  const before = fixture.requests.filter(r=>r.url === "/api/panes?roomId=room%3Aalpha").length;
  act(()=>{window.dispatchEvent(new CustomEvent("space:cli-runtime-visibility-changed"));});
  await waitFor(()=>expect(fixture.requests.filter(r=>r.url === "/api/panes?roomId=room%3Aalpha").length).toBeGreaterThan(before));
  await act(async()=>{await new Promise(resolve=>setTimeout(resolve,80));});
  expect(shown()?.dataset.spacePaneId).toBe(a[0]!.id);
});

it.each([true,false])("keeps Beta's own panes when an earlier drag in Alpha settles, success=%s", async (success) => {
  const gate=deferred<void>();
  const a=terminalPanes(roomA,2);
  const b=terminalPanes(roomB,2);
  installFetchFixture({rooms,panesByRoom:{[roomA]:a,[roomB]:b}});
  const delegate=globalThis.fetch;
  let submitted=0;
  vi.stubGlobal("fetch", async(input:RequestInfo | URL,init?:RequestInit)=>{
    if(String(input)==="/api/rooms/room%3Aalpha/panes/reorder" && init?.method==="POST") {
      submitted++;
      await gate.promise;
      if(!success) return new Response(JSON.stringify({error:{code:"TEMPORARY",message:"Reorder rejected in fixture"}}),{status:503,headers:{"content-type":"application/json"}});
    }
    return delegate(input,init);
  });
  const {container}=render(<App/>);
  try {
    await waitFor(()=>expect(layerFor(container,roomA)?.dataset.terminalPrefillReady).toBe("true"));
    const beta=await open(container,roomB,"Beta");
    const alpha=await open(container,roomA,"Alpha");
    const cards=[...alpha.querySelectorAll<HTMLElement>("[data-space-pane-id]")];
    fireEvent.dragStart(cards[1]!.querySelector(".pane-title-text")!);
    fireEvent.dragOver(cards[0]!);
    fireEvent.drop(cards[0]!);
    await waitFor(()=>expect(submitted).toBe(1));
    await open(container,roomB,"Beta");
    const expected=b.map(p=>p.id);
    expect(paneIdsIn(beta)).toEqual(expected);
    await act(async()=>{gate.resolve();await new Promise(resolve=>setTimeout(resolve,100));});
    expect(paneIdsIn(beta)).toEqual(expected);
  } finally {gate.resolve();}
});

it("keeps Beta's dropped grid position when Alpha's layout reply lands while Beta is shown", async () => {
  const gate = deferred<void>();
  const a = terminalPanes(roomA,4);
  const b = terminalPanes(roomB,4);
  const fixture = installFetchFixture({rooms:rooms.map(r=>({...r,paneLayoutColumns:3})),panesByRoom:{[roomA]:a,[roomB]:b},paneLayoutDeferred:gate.promise});
  const {container} = render(<App/>);
  try {
    const cardFor = () => layerFor(container,roomB)!.querySelector<HTMLElement>('[data-space-pane-id="' + b[3]!.id + '"]')!;
    await waitFor(() => expect(layerFor(container,roomA)?.dataset.terminalPrefillReady).toBe("true"));
    await open(container,roomB,"Beta");
    await waitFor(() => expect(cardFor()?.dataset.gridColumnStart).toBe("1"));
    fireEvent.dragStart(cardFor().querySelector<HTMLElement>(".pane-title-text")!);
    const target = await waitFor(() => {
      const slot = [...layerFor(container,roomB)!.querySelectorAll<HTMLElement>(".pane-grid-drop-slot")].find(s => s.style.gridColumn === "3" && s.style.gridRow === "2");
      expect(slot).toBeTruthy();
      return slot!;
    });
    fireEvent.drop(target);
    await waitFor(() => expect(fixture.requests.some(r => r.method === "POST" && r.url === "/api/rooms/room%3Abeta/panes/reorder")).toBe(true));
    await act(async () => {await new Promise(resolve=>setTimeout(resolve,70));});
    expect(cardFor().dataset.gridColumnStart).toBe("3");
    await open(container,roomA,"Alpha");
    fireEvent.click(await workspaceAction("Pane layout"));
    fireEvent.click((await screen.findAllByRole("menuitemradio", {name: /Fullscreen/}))[0]!);
    await waitFor(() => expect(fixture.requests.some(r => r.url === "/api/rooms/room%3Aalpha/pane-layout" && r.method === "PUT")).toBe(true));
    await open(container,roomB,"Beta");
    await act(async () => { gate.resolve(); await new Promise(resolve=>setTimeout(resolve,80)); });
    await open(container,roomA,"Alpha");
    await open(container,roomB,"Beta");
    expect(cardFor().dataset.gridColumnStart).toBe("3");
  } finally { gate.resolve(); }
});
