import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Pane } from "@space/contracts";
import { registerFullscreenPaint } from "../src/features/terminal-pane/fullscreen-buffered-paint.js";
import { useFullscreenPaneNavigation } from "../src/features/pane-grid/use-fullscreen-pane-navigation.js";
import { createTerminalOutputCoordinator } from "../src/features/terminal-pane/terminal-output-coordinator.js";

const panes = ["one", "two", "three"].map((id,order) => ({ id, order, mode:"TERMINAL" } as Pane));
const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); vi.useRealTimers(); });
function fixture() {
  let writable=false, parsed: (()=>void) | undefined, paint: (()=>void) | undefined;
  const coordinator=createTerminalOutputCoordinator({roomId:"room",paneId:"two",isWritable:()=>writable,write:(_,done)=>{parsed=done;}});
  const refresh=vi.fn(), dispose=vi.fn();
  const off=registerFullscreenPaint("two",()=>({rows:40,refresh,onRender:cb=>{paint=()=>cb({start:0,end:39});return {dispose};}}),coordinator.afterBufferedTail);
  cleanups.push(()=>{off();coordinator.dispose();});
  const select=vi.fn();
  const hook=renderHook(({room})=>useFullscreenPaneNavigation(room,"one",panes,select),{initialProps:{room:"room"}});
  return {select, result:hook.result, room:(room:string)=>hook.rerender({room}), coordinator, refresh,dispose,off,
    next:()=>act(()=>hook.result.current.navigate("next","one")), reveal:()=>{writable=true;void coordinator.reveal();}, parsed:()=>parsed?.(),paint:()=>paint?.()};
}
it("selects an idle destination synchronously without staging a render",()=>{const f=fixture();f.next();expect(f.select).toHaveBeenCalledWith("two");expect(f.result.current.stagingPaneId).toBeNull();expect(f.refresh).not.toHaveBeenCalled();});
it("holds until the buffered tail at click time is parsed AND rendered; later writes do not delay selection",async()=>{
  const f=fixture();await f.coordinator.enqueue("queued");f.next();expect(f.result.current.stagingPaneId).toBe("two");expect(f.select).not.toHaveBeenCalled();
  f.reveal();void f.coordinator.enqueue("later");f.parsed();expect(f.refresh).toHaveBeenCalledWith(0,39);expect(f.select).not.toHaveBeenCalled();
  act(f.paint);expect(f.select).toHaveBeenCalledWith("two");expect(f.dispose).toHaveBeenCalledOnce();expect(f.result.current.stagingPaneId).toBeNull();
});
it("does not let a superseded arrow or a room change commit a stale selection",async()=>{const f=fixture();await f.coordinator.enqueue("queued");f.next();f.next();expect(f.select.mock.calls).toEqual([["three"]]);f.next();f.room("elsewhere");f.reveal();act(f.parsed);act(f.paint);expect(f.select.mock.calls).toEqual([["three"]]);});
it("releases the old pane if the pending renderer disconnects or stalls",async()=>{vi.useFakeTimers();const f=fixture();await f.coordinator.enqueue("queued");f.next();act(()=>vi.runAllTimers());expect(f.select.mock.calls).toEqual([["two"]]);f.next();act(f.off);expect(f.select.mock.calls).toEqual([["two"],["two"]]);});
