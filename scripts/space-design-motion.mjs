#!/usr/bin/env node
// Ready motion presets for template designs (plan clipboard:eomyn4R-tqpn stage 12). The still's own document (buildHtml, fitted
// like the still) is animated from DevTools and written frame by frame to ffmpeg, so the video ends on exactly the still.
//   space-design-motion.mjs --preset <id> --template <id> --format <id> --params <json|file> --out <dir>
//     [--brand-kit <json|file>] [--logo <path>] [--background <path>] [--screenshot <path>] [--duration <sec>] [--gif]
/* global document, window, innerWidth, innerHeight, getComputedStyle -- pageSetup runs in the page */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { DESIGN_MOTION_PRESETS, designMinTextPx, resolveDesignFormat } from "../packages/contracts/dist/index.js";
import { renderHtml, startChrome } from "./lib/space-chrome-render.mjs";
import { buildHtml, fitSelector, validateRequest } from "./space-design-render.mjs";

const PRESET_IDS = DESIGN_MOTION_PRESETS.map((preset) => preset.id);
export const MOTION_FPS = 30;
const EXIT_MS = 300;
const GIF_MAX_SEC = 10; // A GIF has no seeking and grows fast: the first ten seconds, the MP4 carries the rest.
const brandRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "apps", "web", "public", "brand");

/**
 * Runs in the page, from DevTools (the document's own scripts stay off): every visible element gets one paused entrance, and
 * `__motion.seek(ms)` shows the entrance at that time; at its end the document is the untouched still again. `__motion.exit(part)`
 * moves the text out (carousel pages). Answers when the entrance ends and how many words there are to read.
 */
function pageSetup(preset) {
  const safe = document.querySelector(".safe") ?? document.body;
  const items = [...safe.querySelectorAll(".t, img, .rule, .mark, h1, p")].filter((element) => element.getBoundingClientRect().width > 0);
  const words = (text) => text.trim().split(/\s+/).filter(Boolean).length;
  const shift = Math.round(Math.min(innerWidth, innerHeight) * 0.025);
  const undo = [];
  const steps = [];
  let end = 0;
  // One keyframe: the entrance ends on the element's own style, whatever it is.
  const enter = (element, at, { from = `translateY(${shift}px)`, ms = 600, easing = "cubic-bezier(.2,.7,.2,1)" } = {}) => {
    element.animate([{ opacity: 0, transform: from, offset: 0 }], { duration: ms, delay: at, fill: "both", easing }).pause();
    end = Math.max(end, at + ms);
  };
  const need = (selector, what) => safe.querySelector(selector) ?? (() => { throw new Error(`The ${preset} preset needs ${what}.`); })();
  let at = 200;
  if (preset === "kinetic-headline") {
    const headline = need(".headline, .quote, h1", "a headline");
    const html = headline.innerHTML;
    undo.push(() => { headline.innerHTML = html; });
    // Gradient text is painted through the headline's own text: a moving word carries the gradient itself.
    const clipped = getComputedStyle(headline).backgroundClip === "text";
    const parts = headline.textContent.split(/(\s+)/);
    headline.textContent = "";
    for (const part of parts) {
      if (!part.trim()) { headline.append(part); continue; }
      const word = document.createElement("span");
      word.textContent = part;
      word.style.cssText = `display:inline-block${clipped ? ";background:inherit;-webkit-background-clip:text;background-clip:text" : ""}`;
      headline.append(word);
    }
    for (const item of items) {
      if (item !== headline) { enter(item, at); at += 200; continue; }
      for (const word of headline.children) { enter(word, at, { from: "translateY(.4em)", ms: 420 }); at += 140; }
      at += 280;
    }
  } else if (preset === "logo-sting") {
    const logo = need("img.logo", "a logo (the logo template, or a brand kit with a logo)");
    enter(logo, at, { from: "scale(.6)", ms: 700, easing: "cubic-bezier(.34,1.56,.64,1)" });
    at += 550;
    for (const item of items) if (item !== logo) { enter(item, at); at += 200; }
  } else if (preset === "count-up") {
    const number = need(".statistic", "a statistic (the stat-card template)");
    const text = number.textContent;
    const match = /\d[\d.,]*\d|\d/.exec(text);
    if (!match) throw new Error("The count-up preset needs a number in the statistic.");
    const decimal = /[.,](\d{1,2})$/.exec(match[0]);
    const whole = decimal ? match[0].slice(0, decimal.index) : match[0];
    const group = /[.,]/.exec(whole)?.[0] ?? "";
    const target = Number(`${whole.replace(/[.,]/g, "")}.${decimal?.[1] ?? "0"}`);
    const shown = (value) => {
      const [int, fraction] = value.toFixed(decimal ? decimal[1].length : 0).split(".");
      return `${group ? int.replace(/\B(?=(\d{3})+$)/g, group) : int}${decimal ? decimal[0][0] + fraction : ""}`;
    };
    // The box keeps its final width, so shorter numbers on the way do not move the layout.
    const style = number.getAttribute("style");
    number.style.minWidth = `${number.getBoundingClientRect().width}px`;
    undo.push(() => { number.textContent = text; if (style === null) number.removeAttribute("style"); else number.setAttribute("style", style); });
    const from = at;
    const countMs = 1400;
    enter(number, at, { from: "none", ms: 300 });
    steps.push((ms) => {
      const part = Math.min(1, Math.max(0, (ms - from) / countMs));
      number.textContent = text.slice(0, match.index) + shown(target * (1 - (1 - part) ** 3)) + text.slice(match.index + match[0].length);
    });
    end = Math.max(end, from + countMs);
    at += 500;
    for (const item of items) if (item !== number) { enter(item, at); at += 200; }
  } else {
    const from = preset === "carousel-reel" ? `translateX(${shift * 2}px)` : undefined;
    for (const item of items) { enter(item, at, from ? { from, ms: 500 } : {}); at += preset === "carousel-reel" ? 120 : 220; }
  }
  window.__motion = {
    seek(ms) {
      if (ms >= end) { for (const animation of document.getAnimations()) animation.cancel(); for (const restore of undo) restore(); return; }
      for (const animation of document.getAnimations()) animation.currentTime = ms;
      for (const step of steps) step(ms);
    },
    exit(part) { safe.style.opacity = String(1 - part); safe.style.transform = `translateX(${-part * shift * 2}px)`; }
  };
  return { end, words: items.reduce((sum, item) => sum + words(item.textContent ?? ""), 0) };
}

/** One document's frames: its entrance up to the finished still, and (carousel pages before the last) its exit. */
async function pageFrames(chrome, input, preset, exit) {
  const { width, height } = input;
  const html = await buildHtml(input);
  const shot = async (sid, expression) => {
    await chrome.send("Runtime.evaluate", { expression }, sid);
    const { data } = await chrome.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width, height, scale: 1 }, captureBeyondViewport: false }, sid);
    return Buffer.from(data, "base64");
  };
  const { image: still, overflow, measured } = await renderHtml(chrome, { html, width, height, isolated: true, fitWithin: fitSelector(input.templateId), measure: async (sid) => {
    const { result, exceptionDetails } = await chrome.send("Runtime.evaluate", { expression: `(${pageSetup})(${JSON.stringify(preset)})`, returnByValue: true }, sid);
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description?.split("\n")[0].replace(/^Error: /, "") ?? "The motion preset failed in the page.");
    const { end, words } = result.value;
    const entrance = [];
    for (let ms = 0; ms < end; ms += 1000 / MOTION_FPS) entrance.push(await shot(sid, `__motion.seek(${ms})`));
    const last = await shot(sid, `__motion.seek(${end})`);
    const leaving = [];
    if (exit) for (let ms = 1000 / MOTION_FPS; ms <= EXIT_MS; ms += 1000 / MOTION_FPS) leaving.push(await shot(sid, `__motion.exit(${ms / EXIT_MS})`));
    return { entrance, last, leaving, words };
  } });
  return { ...measured, overflow, endsOnStill: measured.last.equals(still) };
}

function run(command, args) {
  const child = spawn(command, args, { stdio: ["pipe", "ignore", "pipe"] });
  let stderr = "";
  child.stdin.on("error", () => undefined); // A dead ffmpeg is reported by its exit, not by the broken pipe.
  child.stderr.on("data", (chunk) => { stderr = (stderr + chunk).slice(-2000); });
  const done = new Promise((resolveDone, reject) => {
    child.on("error", (error) => reject(new Error(`${command} could not start: ${error.message}`)));
    child.on("close", (code) => code === 0 ? resolveDone() : reject(new Error(`${command} failed (${code}): ${stderr.trim()}`)));
  });
  return { stdin: child.stdin, done };
}

/** The carousel page a slide becomes (carouselPageParams in apps/api/src/design/carousel.ts), without "swipe": a video advances itself. */
const reelPage = (base, slide, index, count) => ({ ...base, ...slide, colors: { ...base.colors, ...slide.colors },
  position: `${index + 1} / ${count}`, swipe: "", cta: index === count - 1 ? slide.cta ?? base.cta ?? "" : "" });

/**
 * Renders a preset to `<outDir>/motion.mp4` (and motion.gif), plus start.png, middle.png and end.png taken from the finished MP4.
 * Every text stays its reading time (2 s, 0.3 s a word when longer); `durationSec` lengthens the last hold up to the format's maximum.
 */
export async function renderMotion({ preset, templateId, formatId, params = {}, brandKit = null, imagePaths = {}, durationSec = 0, gif = false, outDir }) {
  if (!PRESET_IDS.includes(preset)) throw new Error(`preset must be one of ${PRESET_IDS.join(", ")}.`);
  const format = resolveDesignFormat(formatId);
  if (!format?.maxDurationSec) throw new Error(`${formatId} is not a motion format: pick one with a maxDurationSec (story, square, x, linkedin, ...).`);
  const { slides } = params;
  const fields = Object.fromEntries(Object.entries(params).filter(([key]) => key !== "slides" && key !== "motionPreset"));
  const reel = preset === "carousel-reel";
  if (reel && (templateId !== "carousel-slide" || !Array.isArray(slides) || slides.length === 0)) throw new Error("The carousel-reel preset needs the carousel-slide template and params.slides (one entry per page).");
  const pages = reel ? slides.map((slide, index) => reelPage(fields, slide, index, slides.length)) : [fields];
  const logo = imagePaths.logo ?? (String(brandKit?.logos?.[0] ?? "").startsWith("brand:") ? join(brandRoot, basename(brandKit.logos[0].slice("brand:".length))) : undefined);
  const inputs = pages.map((page) => validateRequest({ templateId, width: format.width, height: format.height, params: page,
    imagePaths: { ...imagePaths, ...(logo ? { logo } : {}) }, safeArea: format.safeArea, minTextPx: designMinTextPx(format.id, format.width),
    ...(brandKit ? { brandKit: { name: brandKit.name, colors: brandKit.colors, fonts: brandKit.fonts } } : {}) }));

  await mkdir(outDir, { recursive: true });
  const mp4 = join(outDir, "motion.mp4");
  // shortcut: an odd side (linkedin 1200x627) cannot be 4:2:0, so it is encoded 4:4:4, which Safari and iOS do not play; re-encode at an even size when that matters.
  const even = format.width % 2 === 0 && format.height % 2 === 0;
  const ffmpeg = run("ffmpeg", ["-v", "error", "-y", "-f", "image2pipe", "-framerate", String(MOTION_FPS), "-c:v", "png", "-i", "-", "-an", "-c:v", "libx264", "-crf", "18",
    "-pix_fmt", even ? "yuv420p" : "yuv444p", "-movflags", "+faststart", mp4]);
  ffmpeg.done.catch(() => undefined);
  let frames = 0;
  const write = async (frame, times = 1) => {
    for (let count = 0; count < times; count += 1, frames += 1) if (!ffmpeg.stdin.write(frame)) await Promise.race([once(ffmpeg.stdin, "drain"), ffmpeg.done]);
  };
  const profileDir = await mkdtemp(join(tmpdir(), "design-motion-chrome-"));
  let chrome = null;
  let overflow = false;
  let endsOnStill = true;
  try {
    chrome = await startChrome(profileDir);
    const max = format.maxDurationSec * 1000;
    for (const [index, input] of inputs.entries()) {
      const lastPage = index === inputs.length - 1;
      const page = await pageFrames(chrome, input, preset, !lastPage);
      overflow ||= page.overflow;
      endsOnStill &&= page.endsOnStill;
      for (const frame of page.entrance) await write(frame);
      const spent = (frames / MOTION_FPS) * 1000;
      const reading = Math.max(2000, page.words * 300);
      const hold = lastPage ? Math.min(Math.max(reading, durationSec * 1000 - spent), max - spent) : reading;
      if (hold < reading || spent + hold > max) throw new Error(`This needs more than the ${format.maxDurationSec} s ${format.id} allows: shorten the text, use fewer pages or pick a longer format.`);
      await write(page.last, Math.round((hold / 1000) * MOTION_FPS));
      for (const frame of page.leaving) await write(frame);
    }
    ffmpeg.stdin.end();
    await ffmpeg.done;
  } catch (error) {
    ffmpeg.stdin.destroy();
    await ffmpeg.done.catch(() => undefined);
    await rm(mp4, { force: true }); // Half a video is never left to be uploaded.
    throw error;
  } finally {
    await chrome?.close();
    await rm(profileDir, { recursive: true, force: true });
  }
  const seconds = frames / MOTION_FPS;
  const still = async (name, at) => {
    const path = join(outDir, `${name}.png`);
    await run("ffmpeg", ["-v", "error", "-y", "-ss", at.toFixed(3), "-i", mp4, "-frames:v", "1", path]).done;
    return path;
  };
  const checkFrames = { start: await still("start", Math.min(0.5, seconds / 4)), middle: await still("middle", seconds / 2), end: await still("end", seconds - 0.5) };
  const gifPath = gif ? join(outDir, "motion.gif") : null;
  if (gifPath) await run("ffmpeg", ["-v", "error", "-y", "-t", String(GIF_MAX_SEC), "-i", mp4, "-vf", "fps=15,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=diff_mode=rectangle", gifPath]).done;
  return { preset, templateId, formatId: format.id, width: format.width, height: format.height, fps: MOTION_FPS, durationSec: seconds, maxDurationSec: format.maxDurationSec,
    mp4, gif: gifPath, frames: checkFrames, overflow, endsOnStill };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  (async () => {
    const { values } = parseArgs({ options: { preset: { type: "string" }, template: { type: "string" }, format: { type: "string" }, params: { type: "string" }, out: { type: "string" },
      "brand-kit": { type: "string" }, logo: { type: "string" }, background: { type: "string" }, screenshot: { type: "string" }, duration: { type: "string" }, gif: { type: "boolean" } } });
    for (const key of ["preset", "template", "format", "out"]) if (!values[key]) throw new Error("Usage: space-design-motion.mjs --preset <id> --template <id> --format <id> --params <json|file> --out <dir> [--brand-kit <json|file>] [--logo <path>] [--background <path>] [--screenshot <path>] [--duration <sec>] [--gif]");
    // Text with quotes belongs in a file, never on the command line.
    const json = async (value) => value === undefined ? undefined : JSON.parse(/^\s*[[{]/.test(value) ? value : await readFile(value, "utf8"));
    const imagePaths = Object.fromEntries(["logo", "background", "screenshot"].filter((slot) => values[slot]).map((slot) => [slot, resolve(values[slot])]));
    return renderMotion({ preset: values.preset, templateId: values.template, formatId: values.format, params: await json(values.params) ?? {}, brandKit: await json(values["brand-kit"]) ?? null,
      imagePaths, durationSec: Number(values.duration ?? 0) || 0, gif: Boolean(values.gif), outDir: resolve(values.out) });
  })().then((result) => {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  }, (error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
