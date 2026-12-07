import { evaluateActiveTab, maskReadoutPath, maskReadoutText, type TabOptions } from "./browser-page-readout.js";

/**
 * Design Mode (goal e803 compare gap #4): the operator clicks an element in a pane browser and gets its selector, HTML and computed
 * styles to copy or send to the agent pane. A fixed script in an isolated world over the API's own connection (like the page readout),
 * so the document stays clean for Vault fills; typed values never leave the page (input value attributes and textarea text are dropped).
 */

/** Technical bound on the HTML returned: the rest is cut and its length named; pick a smaller element to read it. */
export const PICK_HTML_CHARS = 4_000;
const PICK_TEXT_CHARS = 300;
const STYLE_NAMES = ["display", "position", "width", "height", "margin", "padding", "box-sizing", "color", "background-color", "font-family", "font-size",
  "font-weight", "line-height", "text-align", "border", "border-radius", "box-shadow", "gap", "flex-direction", "justify-content", "align-items",
  "grid-template-columns", "overflow", "z-index", "opacity"];

export const pickElementScript = (x: number, y: number) => `(() => {
  const el = document.elementFromPoint(${Number(x)}, ${Number(y)});
  if (!el) return { none: true };
  const esc = (value) => window.CSS && CSS.escape ? CSS.escape(value) : String(value).replace(/[^\\w-]/g, '\\\\$&');
  const unique = (selector) => { try { return document.querySelectorAll(selector).length === 1; } catch { return false; } };
  const step = (node) => {
    if (node.id && unique('#' + esc(node.id))) return '#' + esc(node.id);
    const tag = node.tagName.toLowerCase();
    const same = node.parentElement ? [...node.parentElement.children].filter((child) => child.tagName === node.tagName) : [node];
    return same.length > 1 ? tag + ':nth-of-type(' + (same.indexOf(node) + 1) + ')' : tag;
  };
  const parts = [];
  for (let node = el; node && node !== document.documentElement; node = node.parentElement) {
    parts.unshift(step(node));
    if (parts[0].startsWith('#') || unique(parts.join(' > '))) break;
  }
  const copy = el.cloneNode(true);
  for (const field of [copy, ...copy.querySelectorAll('input,textarea')]) {
    if (field.tagName === 'INPUT') field.removeAttribute('value');
    if (field.tagName === 'TEXTAREA') field.textContent = '';
  }
  const html = copy.outerHTML;
  const style = getComputedStyle(el);
  const styles = {};
  for (const name of ${JSON.stringify(STYLE_NAMES)}) { const value = style.getPropertyValue(name); if (value) styles[name] = value; }
  const box = el.getBoundingClientRect();
  const field = el.closest('input,textarea,select,[contenteditable]:not([contenteditable=false])');
  return { host: location.host, path: location.pathname, title: document.title, selector: parts.join(' > '), tag: el.tagName.toLowerCase(),
    html: html.slice(0, ${PICK_HTML_CHARS}), htmlChars: html.length, styles,
    box: { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) },
    text: field ? '' : String(el.innerText ?? el.textContent ?? '').replace(/\\s+/g, ' ').trim().slice(0, ${PICK_TEXT_CHARS}) };
})()`;

export type PickedElement = { host: string; path: string; title: string; selector: string; tag: string; html: string; htmlChars: number;
  styles: Record<string, string>; box: { x: number; y: number; width: number; height: number }; text: string };

/** The element's details as one message an agent can act on. */
export function renderPick(pick: PickedElement): string {
  const cut = pick.htmlChars > pick.html.length ? ` (first ${pick.html.length} of ${pick.htmlChars} characters; pick a smaller element for the rest)` : "";
  return [`Element picked in the browser on ${pick.host}${pick.path}${pick.title ? ` (${pick.title})` : ""}:`,
    `Selector: ${pick.selector}`,
    `Box: ${pick.box.width}x${pick.box.height} at (${pick.box.x}, ${pick.box.y})`,
    ...(pick.text ? [`Text: ${pick.text}`] : []),
    `Computed styles: ${Object.entries(pick.styles).map(([name, value]) => `${name}: ${value}`).join("; ")}`,
    `HTML${cut}:`, "```html", pick.html, "```"].join("\n");
}

export async function pickElement(options: TabOptions, x: number, y: number) {
  const pick = await evaluateActiveTab<PickedElement | { none: true }>(options, pickElementScript(x, y));
  if ("none" in pick) return { none: true as const };
  const masked = { ...pick, path: maskReadoutPath(pick.path), title: maskReadoutText(pick.title), text: maskReadoutText(pick.text) };
  return { ...masked, prompt: renderPick(masked) };
}
