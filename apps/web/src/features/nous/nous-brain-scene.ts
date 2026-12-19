import { projectMemoryPoint, type MemoryPoint3D } from "../memory-workspace/memory-3d.js";

/**
 * Nous's emblem, the scene alone: a brain of memory nodes in 3D, drawn with the Space Memory 3D view's projection. No DOM, so it draws
 * on the page's canvas or, off the main thread, on an OffscreenCanvas in nous-brain.worker.ts (operator 19/12: React work froze it).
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
export interface BrainLive {
  tone: NousBrainTone; turbo: boolean; working: number; waiting: number;
  colors: { main: string; spark: string; wait: string }; aim: { yaw: number; pitch: number };
}
export type BrainRipple = "main" | "spark" | "wait";
/** What the page tells the scene: its live state, sparks to light, a wave to send. */
export type BrainMessage = { type: "live"; live: Partial<BrainLive> } | { type: "ignite"; count: number } | { type: "ripple"; color: BrainRipple; strength: number };
export type BrainContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const SPEED: Record<NousBrainTone, number> = { off: 0.35, idle: 1, thinking: 3.6, warn: 0.6, error: 0.25 };
// Sparks that light by themselves each frame: thinking fires most, an idle mind now and then.
const FIRE_RATE: Record<NousBrainTone, number> = { off: 0, idle: 0.03, thinking: 0.35, warn: 0.01, error: 0 };
const RIPPLE_MS = 1_400;
const BANDS = 4;

export function createBrainScene(context: BrainContext, size: number) {
  const state: BrainLive = { tone: "idle", turbo: false, working: 0, waiting: 0, colors: { main: "#61d2c3", spark: "#61d2c3", wait: "#efc56c" }, aim: { yaw: 0, pitch: 0 } };
  const sparks = new Map<number, number>();
  let ripples: Array<{ born: number; color: BrainRipple; strength: number }> = [];
  const lean = { yaw: 0, pitch: 0 };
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

  // Links and nodes go out in a few batched paths by depth band, not one stroke each.
  const draw = (now: number) => {
    context.clearRect(0, 0, size, size);
    const { main, spark } = state.colors;
    const dim = state.tone === "off" ? 0.45 : 1;
    // Breathing: slow at rest, quicker while thinking or in Turbo.
    const pace = state.tone === "thinking" || state.turbo ? 520 : 1_500;
    const camera = { yaw: yaw + lean.yaw, pitch: -0.28 + lean.pitch, zoom: 1.02 * (1 + 0.025 * Math.sin(now / pace)) };
    const projected = brain.points.map((point) => projectMemoryPoint(point, camera, scale, size, size));
    for (const wave of ripples) {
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
    for (const [index, light] of sparks) {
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
  const advance = (now: number, step: number) => {
    yaw += 0.012 * SPEED[state.tone] * (state.turbo ? 1.8 : 1) * step;
    orbit += 0.008 * (state.turbo ? 2.2 : 1) * step;
    lean.yaw += (state.aim.yaw - lean.yaw) * Math.min(1, 0.12 * step);
    lean.pitch += (state.aim.pitch - lean.pitch) * Math.min(1, 0.12 * step);
    for (const [index, light] of sparks) {
      const next = light - 0.05 * step;
      // Halfway out a spark jumps once to a linked node, so thought runs along the network.
      if (light > 0.5 && next <= 0.5) {
        const around = neighbours[index]!;
        const other = around[Math.floor(Math.random() * around.length)];
        if (other !== undefined) sparks.set(other, 1);
      }
      if (next <= 0) sparks.delete(index); else sparks.set(index, next);
    }
    const rate = (FIRE_RATE[state.tone] + (state.turbo ? 0.2 : 0)) * step;
    if (sparks.size < (state.turbo ? 20 : 12) && Math.random() < rate) sparks.set(Math.floor(Math.random() * NODE_COUNT), 1);
    ripples = ripples.filter((wave) => now - wave.born < RIPPLE_MS);
    // Turbo sends a wave out every few seconds.
    if (state.turbo && Math.random() < 0.012 * step) ripples.push({ born: now, color: "spark", strength: 0.45 });
  };

  return {
    apply(message: BrainMessage) {
      if (message.type === "live") Object.assign(state, message.live);
      else if (message.type === "ignite") for (let at = 0; at < message.count; at += 1) sparks.set(Math.floor(Math.random() * NODE_COUNT), 1);
      else ripples.push({ born: performance.now(), color: message.color, strength: message.strength });
    },
    draw,
    frame(now: number) {
      const step = last ? Math.min(3, (now - last) / 33) : 1;
      last = now;
      advance(now, step);
      draw(now);
    },
    /** After a pause the next frame starts fresh, not with one long jump. */
    pause() { last = 0; }
  };
}
