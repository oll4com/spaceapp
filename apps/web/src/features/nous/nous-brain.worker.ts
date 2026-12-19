import { createBrainScene, type BrainLive, type BrainMessage } from "./nous-brain-scene.js";

// Nous's emblem off the main thread (operator 19/12): the dock's React work no longer freezes it.
type Init = { type: "init"; canvas: OffscreenCanvas; size: number; ratio: number; live: BrainLive };
type Run = { type: "run"; on: boolean };
let scene: ReturnType<typeof createBrainScene> | null = null;
let running = false;
let frame = 0;
const next = (tick: (now: number) => void) => typeof self.requestAnimationFrame === "function"
  ? self.requestAnimationFrame(tick) : self.setTimeout(() => tick(performance.now()), 16);
const loop = (now: number) => {
  if (!running || !scene) { frame = 0; return; }
  scene.frame(now);
  frame = next(loop);
};

self.onmessage = (event: MessageEvent<Init | Run | BrainMessage>) => {
  const message = event.data;
  if (message.type === "init") {
    const context = message.canvas.getContext("2d");
    if (!context) return;
    context.setTransform(message.ratio, 0, 0, message.ratio, 0, 0);
    scene = createBrainScene(context, message.size);
    scene.apply({ type: "live", live: message.live });
    scene.draw(performance.now());
    // The page's still frame steps aside after this task, when the frame is committed; not on rAF, which a worker may never get (19/12).
    self.setTimeout(() => self.postMessage({ type: "ready" }), 0);
  } else if (message.type === "run") {
    running = message.on;
    if (!running) scene?.pause();
    else if (!frame) frame = next(loop);
  } else if (scene) {
    scene.apply(message);
    if (!running) scene.draw(performance.now());
  }
};
