import { useEffect, useRef } from "react";
import { frameLoop } from "../../window-idle.js";
import { createBrainScene, type BrainLive, type BrainMessage, type NousBrainTone } from "./nous-brain-scene.js";

export type { NousBrainTone } from "./nous-brain-scene.js";

/**
 * Nous's emblem (the scene: nous-brain-scene.ts). One static frame when the dock is hidden, the window idle or the user prefers reduced
 * motion. It lives with SpaceApp (operator 19/12): its colour and pace follow Nous's state and Turbo, a tool step runs a spark through it,
 * a new Inbox line sends an amber wave, an answer flashes it, the answer being written keeps it sparking, every pane at work orbits it
 * (amber while it waits), and it leans toward the pointer and fires on a click. It draws in a worker on an OffscreenCanvas, so the
 * dock's React work never freezes it (operator 19/12: frame drops on every click); without one it draws here.
 */
/** What the emblem reacts to; each counter's rise sets off its reaction once. */
export interface NousBrainSignals {
  tone: NousBrainTone; turbo: boolean; inbox: number; writing: number; working: number; waiting: number;
  /** When the newest tool step and answer were written: times, not counts, so loading earlier messages sets nothing off. */
  steps: string; answers: string;
}

const colorsOf = (host: HTMLElement): BrainLive["colors"] => {
  const style = getComputedStyle(host);
  return { main: style.color || "rgb(125, 211, 252)", spark: style.getPropertyValue("--nous-spark").trim() || style.color, wait: style.getPropertyValue("--dock-warning").trim() || "#efc56c" };
};
const makeCanvas = (host: HTMLElement, size: number, ratio: number) => {
  const canvas = document.createElement("canvas");
  canvas.style.width = `${size}px`;
  canvas.style.height = `${size}px`;
  canvas.width = Math.round(size * ratio);
  canvas.height = Math.round(size * ratio);
  host.append(canvas);
  return canvas;
};

export function NousBrain3D({ size = 88, animate, thinking = false, signals }: { size?: number; animate: boolean; thinking?: boolean; signals?: NousBrainSignals }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const tone: NousBrainTone = signals?.tone ?? (thinking ? "thinking" : "idle");
  const turbo = signals?.turbo ?? false;
  // The latest live state, for a scene made after it (a new size or canvas).
  const live = useRef<BrainLive>({ tone, turbo, working: 0, waiting: 0, colors: { main: "#61d2c3", spark: "#61d2c3", wait: "#efc56c" }, aim: { yaw: 0, pitch: 0 } });
  const send = useRef<(message: BrainMessage) => void>(() => undefined);

  // The canvas is made here, not by React: a canvas handed to a worker can never be handed again (StrictMode runs this twice).
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    Object.assign(live.current, { colors: colorsOf(host) });
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const canvas = makeCanvas(host, size, ratio);
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const root = document.documentElement;
    const running = () => animate && !reduced && !root.hasAttribute("data-window-idle");
    if (typeof Worker !== "undefined" && typeof canvas.transferControlToOffscreen === "function") {
      // The worker takes a moment to start (0.6 s on 19/12, an empty emblem each time the dock opened): a still frame stands in till its first frame.
      const still = makeCanvas(host, size, ratio);
      const context = still.getContext("2d");
      if (context) { context.setTransform(ratio, 0, 0, ratio, 0, 0); const scene = createBrainScene(context, size); scene.apply({ type: "live", live: live.current }); scene.draw(performance.now()); }
      const worker = new Worker(new URL("./nous-brain.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (event: MessageEvent<{ type: string }>) => { if (event.data.type === "ready") still.remove(); };
      const offscreen = canvas.transferControlToOffscreen();
      worker.postMessage({ type: "init", canvas: offscreen, size, ratio, live: live.current }, [offscreen]);
      send.current = (message) => worker.postMessage(message);
      const sync = () => worker.postMessage({ type: "run", on: running() });
      const observer = new MutationObserver(sync);
      observer.observe(root, { attributes: true, attributeFilter: ["data-window-idle"] });
      sync();
      return () => { observer.disconnect(); worker.terminate(); canvas.remove(); still.remove(); send.current = () => undefined; };
    }
    const context = canvas.getContext("2d");
    if (!context) { canvas.remove(); return; }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    const scene = createBrainScene(context, size);
    scene.apply({ type: "live", live: live.current });
    scene.draw(performance.now());
    const moving = running();
    send.current = (message) => { scene.apply(message); if (!moving) scene.draw(performance.now()); };
    const stop = moving ? frameLoop((now) => scene.frame(now), 0) : () => undefined;
    return () => { stop(); canvas.remove(); send.current = () => undefined; };
  }, [animate, size]);

  const previous = useRef<NousBrainSignals | undefined>(undefined);
  useEffect(() => {
    const host = hostRef.current;
    const next: Partial<BrainLive> = { tone, turbo, working: signals?.working ?? 0, waiting: signals?.waiting ?? 0 };
    if (host) next.colors = colorsOf(host);
    Object.assign(live.current, next);
    send.current({ type: "live", live: next });
    const before = previous.current;
    previous.current = signals;
    const ignite = (count: number) => send.current({ type: "ignite", count });
    const ripple = (color: "main" | "spark" | "wait", strength = 1) => send.current({ type: "ripple", color, strength });
    // The first reading only sets the scene: the history loading in is not news.
    if (before && signals) {
      if (signals.steps > before.steps) { ignite(3); ripple("spark", 0.5); }
      if (signals.inbox > before.inbox) { ignite(5); ripple("wait"); }
      if (signals.answers > before.answers) { ignite(14); ripple("main"); }
      if (signals.writing > before.writing) ignite(2);
      if (signals.turbo && !before.turbo) { ignite(18); ripple("spark"); ripple("spark", 0.6); }
      if (signals.tone !== before.tone) ripple("main", 0.6);
    }
  }, [tone, turbo, signals?.steps, signals?.inbox, signals?.answers, signals?.writing, signals?.working, signals?.waiting]);

  // It leans toward the pointer and fires where it is clicked: a living emblem, not a control (no keyboard role needed).
  const aim = (event: { clientX: number; clientY: number; currentTarget: HTMLDivElement }) => {
    const box = event.currentTarget.getBoundingClientRect();
    live.current.aim = { yaw: ((event.clientX - box.left) / box.width - 0.5) * 0.9, pitch: ((event.clientY - box.top) / box.height - 0.5) * 0.5 };
    send.current({ type: "live", live: { aim: live.current.aim } });
  };
  return <div ref={hostRef} className={`nous-brain is-${tone}${turbo ? " is-turbo" : ""}`} style={{ width: size, height: size }} role="img"
    aria-label="Nous, the mind of SpaceApp" onPointerMove={aim}
    onPointerLeave={() => { live.current.aim = { yaw: 0, pitch: 0 }; send.current({ type: "live", live: { aim: live.current.aim } }); }}
    onPointerDown={() => { send.current({ type: "ignite", count: 10 }); send.current({ type: "ripple", color: "spark", strength: 0.8 }); }} />;
}
