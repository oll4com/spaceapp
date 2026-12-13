// Design quality gate (plan clipboard:eomyn4R-tqpn, stage 1): measures every text layer of a rendered template from DevTools.
// PNG shots of the same document: as rendered, with the letters transparent (the background under them), and with the letters
// solid white and solid black (their coverage, so anti-aliased edges, which read as low contrast, are left out). Contrast is
// read from what Chrome drew (photos, gradients, shadows, opacity) without parsing CSS and without a new dependency. The verdict
// (limits, pass, reasons) is evaluateDesignChecks in packages/contracts/src/design.ts; this file only measures.

/** Text layers and their roles: the templates' `.t` fields, and screenshot-frame's h1 and p. */
const ROLES = { headline: "headline", sub: "subline", cta: "cta", badge: "badge", url: "url", version: "version", quote: "quote", author: "author" };

const textsExpression = `(() => { const roles = ${JSON.stringify(ROLES)};
  return [...document.querySelectorAll(".t, .text > h1, .text > p")].flatMap((element) => {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0 || !element.textContent.trim()) return [];
    const style = getComputedStyle(element);
    const role = [...element.classList].map((name) => roles[name]).find(Boolean) ?? (element.tagName === "H1" ? "headline" : "subline");
    let opacity = 1;
    for (let node = element; node; node = node.parentElement) opacity *= Number(getComputedStyle(node).opacity);
    return [{ role, px: Math.round(parseFloat(style.fontSize) * 10) / 10, bold: Number(style.fontWeight) >= 700,
      box: { x: rect.left, y: rect.top, width: rect.width, height: rect.height, opacity } }];
  }); })()`;
// The letters in one paint: transparent (the background alone), or solid white or black (their coverage). Gradient text
// (background-clip:text) loses its background; pills, borders, shadows and the page stay as they were.
const paintTextExpression = (color) => `(() => { for (const element of document.querySelectorAll(".t, .text > h1, .text > p")) {
  element.style.setProperty("background-image", "none", "important");
  for (const property of ["color", "-webkit-text-fill-color", "text-decoration-color"]) element.style.setProperty(property, "${color}", "important");
} return true; })()`;

/** WCAG 2 relative luminance and contrast, and the per-box pixel analysis; run as page script on a blank tab. */
const analyse = `async (shots, boxes) => {
  const decode = async (base64) => { const bitmap = await createImageBitmap(await (await fetch("data:image/png;base64," + base64)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height); const context = canvas.getContext("2d"); context.drawImage(bitmap, 0, 0);
    return context.getImageData(0, 0, bitmap.width, bitmap.height); };
  const [a, b, w, k] = await Promise.all([shots.withText, shots.background, shots.white, shots.black].map(decode));
  const linear = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const luminance = (d, i) => 0.2126 * linear(d[i]) + 0.7152 * linear(d[i + 1]) + 0.0722 * linear(d[i + 2]);
  return boxes.map((box) => {
    const x0 = Math.max(0, Math.floor(box.x)), y0 = Math.max(0, Math.floor(box.y));
    const x1 = Math.min(a.width, Math.ceil(box.x + box.width)), y1 = Math.min(a.height, Math.ceil(box.y + box.height));
    // Coverage: white letters minus black letters over the same background is 255 x how much of the pixel the letter covers
    // (times the layer's opacity, taken out again so a half-transparent layer is not read as thin).
    const ratios = [];
    let letterPixels = 0;
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) {
      const i = (y * a.width + x) * 4;
      const coverage = Math.max(w.data[i] - k.data[i], w.data[i + 1] - k.data[i + 1], w.data[i + 2] - k.data[i + 2]) / 255 / box.opacity;
      if (coverage > 0.05) letterPixels += 1;
      // Anti-aliased edges are part letter, part background: un-blend them to the letter's own colour (as seen through the
      // layer's opacity); edges under half covered would only amplify rounding.
      if (coverage < 0.5) continue;
      const seen = [0, 1, 2].map((c) => Math.min(255, Math.max(0, b.data[i + c] + (a.data[i + c] - b.data[i + c]) / Math.min(1, coverage))));
      const [fg, bg] = [luminance(seen, 0), luminance(b.data, i)];
      ratios.push((Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05));
    }
    if (!ratios.length) return { contrast: null, letterPixels };
    ratios.sort((x, y) => x - y);
    // The 10th percentile: the worst stretch of the text (a light patch of a photo), not one stray pixel.
    return { contrast: Math.round(ratios[Math.floor(ratios.length * 0.1)] * 100) / 100, letterPixels };
  });
}`;

async function evaluate(chrome, sid, expression, awaitPromise = false) {
  const { result, exceptionDetails } = await chrome.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise }, sid);
  if (exceptionDetails) throw new Error(`Design checks: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
  return result?.value;
}
const pngShot = async (chrome, sid, width, height) => (await chrome.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width, height, scale: 1 }, captureBeyondViewport: false }, sid)).data;

/**
 * Measures the rendered document in tab `sid` (call it after the fit and the final shot; it changes the page). `safeArea`: the
 * format's insets. Returns `[{role, px, bold, contrast, insideSafeArea, letterPixels}]`, one entry per visible text layer.
 */
export async function measureTexts(chrome, sid, { width, height, safeArea = { top: 0, right: 0, bottom: 0, left: 0 } }) {
  const texts = await evaluate(chrome, sid, textsExpression);
  if (!texts.length) return [];
  const shots = { withText: await pngShot(chrome, sid, width, height) };
  for (const [name, color] of [["background", "transparent"], ["white", "#ffffff"], ["black", "#000000"]]) {
    await evaluate(chrome, sid, paintTextExpression(color));
    shots[name] = await pngShot(chrome, sid, width, height);
  }
  const { targetId } = await chrome.send("Target.createTarget", { url: "about:blank" });
  let results;
  try {
    const { sessionId } = await chrome.send("Target.attachToTarget", { targetId, flatten: true });
    results = await evaluate(chrome, sessionId, `(${analyse})(${JSON.stringify(shots)}, ${JSON.stringify(texts.map((text) => text.box))})`, true);
  } finally {
    await chrome.send("Target.closeTarget", { targetId }).catch(() => undefined);
  }
  const safe = { left: safeArea.left - 1, top: safeArea.top - 1, right: width - safeArea.right + 1, bottom: height - safeArea.bottom + 1 };
  return texts.map(({ role, px, bold, box }, index) => ({ role, px, bold, contrast: results[index].contrast, letterPixels: results[index].letterPixels,
    insideSafeArea: box.x >= safe.left && box.y >= safe.top && box.x + box.width <= safe.right && box.y + box.height <= safe.bottom }));
}
