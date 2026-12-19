import { useEffect, useRef } from "react";
import { frameLoop } from "../../window-idle.js";
import { projectMemoryPoint, type MemoryPoint3D } from "../memory-workspace/memory-3d.js";

/**
 * Nous's emblem: a brain of memory nodes in 3D, drawn with the Space Memory 3D view's projection and turning slowly.
 * Two hemispheres of points on rippled half-ellipsoids, each node linked to its nearest neighbours. One static frame
 * when the dock is hidden or the user prefers reduced motion. It lives with SpaceApp (operator 19/12): its colour and pace follow Nous's
 * state and Turbo, a tool step runs a spark through it, a new Inbox line sends an amber wave, an answer flashes it, the answer being
 * written keeps it sparking, every pane at work orbits it (amber while it waits), and it leans toward the pointer and fires on a click.
 */
const NODE_COUNT = 110;
const LINKS_PER_NODE = 2;

function brainNodes(): { points: MemoryPoint3D[]; links: Array<[number, number]> } {
  const golden = Math.PI * (3 - Math.sqrt(5));
  const points: MemoryPoint3D[] = [];
  for (let index = 0; index < NODE_COUNT; index += 1) {
    const y = 1 - (2 * (index + 0.5)) / NODE_COUNT;
    const ring = Math.sqrt(1 - y * y);
    const theta = index * golden;
    const x = Math.cos(theta) * ring;
    const z = Math.sin(theta) * ring;
    // Gyri: a gentle ripple over the surface; the hemispheres part along the middle; the base is flatter.
    const ripple = 1 + 0.07 * Math.sin(theta * 5) * Math.sin(y * 9);
    const side = x >= 0 ? 1 : -1;
    let height = y * 40 * ripple;
    if (height < -22) height = -22 + (height + 22) * 0.45;
    points.push({ x: x * 44 * ripple + side * 5, y: height, z: z * 58 * ripple });
  }
  const links: Array<[number, number]> = [];
  const seen = new Set<string>();
  points.forEach((point, index) => {
    const nearest = points.map((other, at) => ({ at, distance: (other.x - point.x) ** 2 + (other.y - point.y) ** 2 + (other.z - point.z) ** 2 }))
      .filter((entry) => entry.at !== index && Math.sign(points[entry.at]!.x) === Math.sign(point.x))
      .sort((left, right) => left.distance - right.distance).slice(0, LINKS_PER_NODE);
    for (const { at } of nearest) {
      const key = index < at ? `${index}:${at}` : `${at}:${index}`;
      if (!seen.has(key)) { seen.add(key); links.push([index, at]); }
    }
  });
  return { points, links };
}

const brain = brainNodes();
// Each node's linked nodes, for a spark's jump and glow without a search each frame.
const neighbours = brain.points.map((_, index) => brain.links.flatMap(([from, to]) => from === index ? [to] : to === index ? [from] : []));

export type NousBrainTone = "off" | "idle" | "thinking" | "warn" | "error";
/** What the emblem reacts to; each counter's rise sets off its reaction once. */
export interface NousBrainSignals {
  tone: NousBrainTone; turbo: boolean; inbox: number; writing: number; working: number; waiting: number;
  /** When the newest tool step and answer were written: times, not counts, so loading earlier messages sets nothing off. */
  steps: string; answers: string;
}

const SPEED: Record<NousBrainTone, number> = { off: 0.35, idle: 1, thinking: 3.6, warn: 0.6, error: 0.25 };
// Sparks that light by themselves each frame: thinking fires most, an idle mind now and then.
const FIRE_RATE: Record<NousBrainTone, number> = { off: 0, idle: 0.03, thinking: 0.35, warn: 0.01, error: 0 };
const RIPPLE_MS = 1_400;
type Ripple = { born: number; color: "main" | "spark" | "wait"; strength: number };

export function NousBrain3D({ size = 88, animate, thinking = false, signals }: { size?: number; animate: boolean; thinking?: boolean; signals?: NousBrainSignals }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const tone: NousBrainTone = signals?.tone ?? (thinking ? "thinking" : "idle");
  const turbo = signals?.turbo ?? false;
  // The loop reads everything from here, so a change never restarts it (the turn and the sparks carry on).
  const live = useRef({
    tone, turbo, working: 0, waiting: 0, sparks: new Map<number, number>(), ripples: [] as Ripple[],
    lean: { yaw: 0, pitch: 0 }, aim: { yaw: 0, pitch: 0 }, colors: { main: "", spark: "", wait: "" }, redraw: (): void => undefined
  });
  const ignite = (count: number) => {
    for (let at = 0; at < count; at += 1) live.current.sparks.set(Math.floor(Math.random() * NODE_COUNT), 1);
  };
  const ripple = (color: Ripple["color"], strength = 1) => live.current.ripples.push({ born: performance.now(), color, strength });

  const previous = useRef<NousBrainSignals | undefined>(undefined);
  useEffect(() => {
    const now = live.current;
    const canvas = canvasRef.current;
    if (canvas) {
      const style = getComputedStyle(canvas);
      now.colors = { main: style.color || "rgb(125, 211, 252)", spark: style.getPropertyValue("--nous-spark").trim() || style.color,
        wait: style.getPropertyValue("--dock-warning").trim() || "#efc56c" };
    }
    now.tone = tone; now.turbo = turbo; now.working = signals?.working ?? 0; now.waiting = signals?.waiting ?? 0;
    const before = previous.current;
    previous.current = signals;
    // The first reading only sets the scene: the history loading in is not news.
    if (before && signals) {
      if (signals.steps > before.steps) { ignite(3); ripple("spark", 0.5); }
      if (signals.inbox > before.inbox) { ignite(5); ripple("wait"); }
      if (signals.answers > before.answers) { ignite(14); ripple("main"); }
      if (signals.writing > before.writing) ignite(2);
      if (signals.turbo && !before.turbo) { ignite(18); ripple("spark"); ripple("spark", 0.6); }
      if (signals.tone !== before.tone) ripple("main", 0.6);
    }
    now.redraw();
  }, [tone, turbo, signals?.steps, signals?.inbox, signals?.answers, signals?.writing, signals?.working, signals?.waiting]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(size * ratio);
    canvas.height = Math.round(size * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    const state = live.current;
    const scale = size / 150;
    const dot = size / 88;
    let yaw = 0.6;
    let orbit = 0;
    let last = 0;

    const satellites = (now: number, behind: boolean) => {
      const total = state.working + state.waiting;
      for (let index = 0; index < total; index += 1) {
        const angle = orbit + (index * Math.PI * 2) / total;
        const depth = Math.sin(angle);
        if (behind !== depth < 0) continue;
        const x = size / 2 + Math.cos(angle) * size * 0.45;
        const y = size / 2 + depth * size * 0.13;
        const waiting = index >= state.working;
        const radius = dot * (1.6 + depth * 0.5) * (waiting ? 1 + 0.25 * Math.sin(now / 260) : 1);
        context.fillStyle = waiting ? state.colors.wait : state.colors.spark;
        context.globalAlpha = (behind ? 0.35 : 0.9) * 0.3;
        context.beginPath(); context.arc(x, y, radius * 2.6, 0, Math.PI * 2); context.fill();
        context.globalAlpha = behind ? 0.45 : 1;
        context.beginPath(); context.arc(x, y, radius, 0, Math.PI * 2); context.fill();
      }
    };

    // Smooth at 60 fps (operator 19/12 "it sticks"): links and nodes go out in a few batched paths by depth band, not one stroke each.
    const BANDS = 4;
    const draw = (now = performance.now()) => {
      context.clearRect(0, 0, size, size);
      const { main, spark } = state.colors;
      const dim = state.tone === "off" ? 0.45 : 1;
      // Breathing: slow at rest, quicker while thinking or in Turbo.
      const pace = state.tone === "thinking" || state.turbo ? 520 : 1_500;
      const camera = { yaw: yaw + state.lean.yaw, pitch: -0.28 + state.lean.pitch, zoom: 1.02 * (1 + 0.025 * Math.sin(now / pace)) };
      const projected = brain.points.map((point) => projectMemoryPoint(point, camera, scale, size, size));
      for (const wave of state.ripples) {
        const age = (now - wave.born) / RIPPLE_MS;
        if (age < 0 || age >= 1) continue;
        context.strokeStyle = wave.color === "main" ? main : wave.color === "wait" ? state.colors.wait : spark;
        context.globalAlpha = (1 - age) * 0.55 * wave.strength;
        context.lineWidth = 1 + (1 - age) * 2;
        context.beginPath(); context.arc(size / 2, size / 2, size * (0.2 + 0.29 * age), 0, Math.PI * 2); context.stroke();
      }
      satellites(now, true);
      // Depth band 0 is the farthest; nearer bands are brighter.
      const band = (z: number) => Math.max(0, Math.min(BANDS - 1, Math.floor((60 - z) / 120 * BANDS)));
      context.strokeStyle = main;
      context.lineWidth = 0.6;
      for (let level = 0; level < BANDS; level += 1) {
        context.globalAlpha = (0.1 + level * 0.12) * dim;
        context.beginPath();
        for (const [from, to] of brain.links) {
          const a = projected[from]!; const b = projected[to]!;
          if (band((a.z + b.z) / 2) !== level) continue;
          context.moveTo(a.x, a.y); context.lineTo(b.x, b.y);
        }
        context.stroke();
      }
      context.fillStyle = main;
      for (let level = 0; level < BANDS; level += 1) {
        context.globalAlpha = (0.3 + level * 0.23) * dim;
        context.beginPath();
        projected.forEach((point) => {
          if (band(point.z) !== level) return;
          const radius = Math.max(0.6, 1.3 * point.perspective * dot);
          context.moveTo(point.x + radius, point.y); context.arc(point.x, point.y, radius, 0, Math.PI * 2);
        });
        context.fill();
      }
      context.strokeStyle = spark;
      context.fillStyle = spark;
      for (const [index, light] of state.sparks) {
        const point = projected[index]!;
        const radius = Math.max(0.6, 1.3 * point.perspective * dot);
        // The lit node's links glow with it.
        context.globalAlpha = light * 0.6;
        context.lineWidth = 0.6 + light;
        context.beginPath();
        for (const other of neighbours[index]!) { const b = projected[other]!; context.moveTo(point.x, point.y); context.lineTo(b.x, b.y); }
        context.stroke();
        context.globalAlpha = light * 0.25;
        context.beginPath(); context.arc(point.x, point.y, radius * 4, 0, Math.PI * 2); context.fill();
        context.globalAlpha = Math.min(1, light + 0.2);
        context.beginPath(); context.arc(point.x, point.y, radius * 1.8, 0, Math.PI * 2); context.fill();
      }
      satellites(now, false);
      context.globalAlpha = 1;
    };
    // `step` is the frame's length in 30 fps frames, so the pace is the same at any frame rate.
    const fire = (now: number, step: number) => {
      for (const [index, light] of state.sparks) {
        const next = light - 0.05 * step;
        // Halfway out a spark jumps once to a linked node, so thought runs along the network.
        if (light > 0.5 && next <= 0.5) {
          const around = neighbours[index]!;
          const other = around[Math.floor(Math.random() * around.length)];
          if (other !== undefined) state.sparks.set(other, 1);
        }
        if (next <= 0) state.sparks.delete(index); else state.sparks.set(index, next);
      }
      const rate = (FIRE_RATE[state.tone] + (state.turbo ? 0.2 : 0)) * step;
      if (state.sparks.size < (state.turbo ? 20 : 12) && Math.random() < rate) state.sparks.set(Math.floor(Math.random() * NODE_COUNT), 1);
      state.ripples = state.ripples.filter((wave) => now - wave.born < RIPPLE_MS);
      // Turbo sends a wave out every few seconds.
      if (state.turbo && Math.random() < 0.012 * step) state.ripples.push({ born: now, color: "spark", strength: 0.45 });
    };

    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    state.redraw = () => draw();
    draw();
    if (!animate || reduced) return () => { state.redraw = () => undefined; };
    const tick = (now: number) => {
      const step = Math.min(3, (now - (last || now)) / 33 || 1);
      last = now;
      const speed = SPEED[state.tone] * (state.turbo ? 1.8 : 1);
      yaw += 0.012 * speed * step;
      orbit += 0.008 * (state.turbo ? 2.2 : 1) * step;
      state.lean.yaw += (state.aim.yaw - state.lean.yaw) * Math.min(1, 0.12 * step);
      state.lean.pitch += (state.aim.pitch - state.lean.pitch) * Math.min(1, 0.12 * step);
      fire(now, step);
      draw(now);
    };
    // Every display frame: a frame now costs a few batched paths.
    const stop = frameLoop(tick, 0);
    return () => { stop(); state.redraw = () => undefined; };
  }, [animate, size]);

  // It leans toward the pointer and fires where it is clicked: a living emblem, not a control (no keyboard role needed).
  const aim = (event: { clientX: number; clientY: number; currentTarget: HTMLCanvasElement }) => {
    const box = event.currentTarget.getBoundingClientRect();
    live.current.aim = { yaw: ((event.clientX - box.left) / box.width - 0.5) * 0.9, pitch: ((event.clientY - box.top) / box.height - 0.5) * 0.5 };
  };
  return <canvas ref={canvasRef} className={`nous-brain is-${tone}${turbo ? " is-turbo" : ""}`} style={{ width: size, height: size }} role="img"
    aria-label="Nous, the mind of SpaceApp" onPointerMove={aim} onPointerLeave={() => { live.current.aim = { yaw: 0, pitch: 0 }; }}
    onPointerDown={() => { ignite(10); ripple("spark", 0.8); }} />;
}
