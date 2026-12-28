export interface LayoutReadSite {
  property: string;
  count: number;
  durationMs: number;
  frames: Array<{ functionName: string | undefined; url: string; line: number; column: number }>;
}

// A read of a clean layout takes microseconds; only one that had to recalculate is worth a stack.
const FORCED_READ_MS = 1;

// Times every synchronous layout read until the returned function restores the page's own accessors and reports.
// shortcut: a property read on a computed style (padding, width) cannot be wrapped, only its style recalculation is timed;
// compare the total with LONG_TASK forcedLayoutMs and wrap that caller if a gap remains.
export function startLayoutReadProbe(): () => { count: number; durationMs: number; sites: LayoutReadSite[] } {
  const slow = new Map<string, { property: string; stack: string; count: number; durationMs: number }>();
  let count = 0;
  let durationMs = 0;
  let nestedMs = 0;
  const timed = <Result>(property: string, read: () => Result): Result => {
    // focus() runs handlers that read layout themselves: each read counts only its own time.
    const outerNestedMs = nestedMs;
    nestedMs = 0;
    const startedAt = performance.now();
    try {
      return read();
    } finally {
      const elapsedMs = performance.now() - startedAt;
      const ownMs = Math.max(0, elapsedMs - nestedMs);
      nestedMs = outerNestedMs + elapsedMs;
      count += 1;
      durationMs += ownMs;
      if (ownMs >= FORCED_READ_MS) {
        const stack = new Error().stack ?? "";
        const key = `${property}\n${stack}`;
        const site = slow.get(key) ?? { property, stack, count: 0, durationMs: 0 };
        site.count += 1;
        site.durationMs += ownMs;
        slow.set(key, site);
      }
    }
  };

  const targets: Array<[object, string[]]> = [
    [Element.prototype, ["clientWidth", "clientHeight", "clientTop", "clientLeft", "scrollWidth", "scrollHeight", "scrollTop", "scrollLeft",
      "getBoundingClientRect", "getClientRects", "scrollIntoView"]],
    [HTMLElement.prototype, ["offsetWidth", "offsetHeight", "offsetTop", "offsetLeft", "offsetParent", "innerText", "focus"]],
    [Range.prototype, ["getBoundingClientRect", "getClientRects"]],
    [CSSStyleDeclaration.prototype, ["getPropertyValue"]],
    [window, ["innerWidth", "innerHeight", "scrollX", "scrollY", "getComputedStyle"]]
  ];
  const restores: Array<() => void> = [];
  for (const [target, properties] of targets) {
    for (const property of properties) {
      const original = Object.getOwnPropertyDescriptor(target, property);
      if (!original?.configurable) continue;
      const { get, set, value } = original;
      if (get) {
        Object.defineProperty(target, property, {
          ...original,
          get(this: unknown) { return timed(property, () => get.call(this)); },
          ...(set ? { set(this: unknown, next: unknown) { timed(property, () => set.call(this, next)); } } : {})
        });
      } else if (typeof value === "function") {
        Object.defineProperty(target, property, {
          ...original,
          value(this: unknown, ...args: unknown[]) {
            return timed(property, () => {
              const result = value.apply(this, args);
              // A computed style is lazy: resolve it here, where its caller is about to pay for it anyway.
              if (property === "getComputedStyle") void (result as CSSStyleDeclaration).display;
              return result;
            });
          }
        });
      } else continue;
      restores.push(() => Object.defineProperty(target, property, original));
    }
  }

  return () => {
    for (const restore of restores) restore();
    return {
      count,
      durationMs,
      sites: [...slow.values()].map(({ stack, ...site }) => ({ ...site, frames: parseFrames(stack) }))
    };
  };
}

// V8 only, like the long animation frames this explains; elsewhere the site has no frames.
function parseFrames(stack: string): LayoutReadSite["frames"] {
  return stack.split("\n").flatMap((row) => {
    // format: v8-stack-frame
    const match = row.match(/^\s*at (?:(.*?)(?: \[as [^\]]*\])? \()?(\S+):(\d+):(\d+)\)?$/);
    return match ? [{ functionName: match[1], url: match[2]!, line: Number(match[3]), column: Number(match[4]) }] : [];
  }).slice(2); // the probe's own two frames
}
