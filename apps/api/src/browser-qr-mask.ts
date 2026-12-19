import jsqr from "jsqr";
import { crc32, deflateSync } from "node:zlib";
import { SpaceConflictError } from "@space/runtime";
import { pngPixels } from "./vault/png-pixels.js";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * A base64 PNG capture with every QR code jsQR finds blacked out (engproj:Mgh5DD6kElb7: a two-step setup QR carries its seed).
 * A PNG it cannot read gives no picture. Non-PNG data (a JPEG/WebP capture) passes as is: runScreenshotCapture asks PNG.
 * shortcut: only QR codes jsQR decodes in the whole frame are found (no 1D barcodes, none drawn too small or cut off); add the crop reader of sealed-fill if one slips through.
 */
export function maskQrCodes(base64: string): string {
  const png = Buffer.from(base64, "base64");
  if (!png.subarray(0, 8).equals(PNG_SIGNATURE)) return base64;
  const pixels = pngPixels(png);
  if (!pixels) throw new SpaceConflictError("The screenshot could not be checked for QR codes.");
  const { data, width, height } = pixels;
  let masked = false;
  try {
    for (let corners = findQr(data, width, height); corners; corners = findQr(data, width, height)) {
      const xs = corners.map(({ x }) => x), ys = corners.map(({ y }) => y);
      const pad = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 10 + 2;
      const x0 = Math.max(0, Math.floor(Math.min(...xs) - pad)), x1 = Math.min(width, Math.ceil(Math.max(...xs) + pad));
      const y0 = Math.max(0, Math.floor(Math.min(...ys) - pad)), y1 = Math.min(height, Math.ceil(Math.max(...ys) + pad));
      let changed = false;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const i = (y * width + x) * 4;
        if (data[i] || data[i + 1] || data[i + 2] || data[i + 3] !== 255) changed = true;
        data[i] = data[i + 1] = data[i + 2] = 0;
        data[i + 3] = 255;
      }
      // Found again in an area already black: stop rather than loop, and give no picture.
      if (!changed) throw new SpaceConflictError("The screenshot could not black out a QR code.");
      masked = true;
    }
    return masked ? encodePng(data, width, height).toString("base64") : base64;
  } finally {
    data.fill(0);
    png.fill(0);
  }
}

/**
 * The base64 PNG with these boxes (viewport CSS px, vaultMaskBoxes) black. `clip` (page CSS px) is the part the PNG shows; a PNG that is
 * neither that part nor the viewport, while a box must go black, gives no picture.
 */
export function blackOutBoxes(base64: string, view: { boxes: Array<[number, number, number, number]>; width: number; height: number; scrollX: number; scrollY: number },
  clip?: { x: number; y: number; width: number; height: number }): string {
  if (!view.boxes.length) return base64;
  const png = Buffer.from(base64, "base64");
  const pixels = png.subarray(0, 8).equals(PNG_SIGNATURE) ? pngPixels(png) : null;
  if (!pixels) throw new SpaceConflictError("The masked screenshot could not black out the card fields.");
  const { data, width, height } = pixels;
  try {
    const area = clip ? { x: clip.x - view.scrollX, y: clip.y - view.scrollY, width: clip.width, height: clip.height } : { x: 0, y: 0, width: view.width, height: view.height };
    const scale = width / area.width;
    if (!(scale > 0) || Math.abs(height - area.height * scale) > Math.max(2, 2 * scale)) {
      throw new SpaceConflictError("The masked screenshot does not show the page's view, so its card fields could not be blacked out.");
    }
    for (const [left, top, boxWidth, boxHeight] of view.boxes) {
      // Two pixels more on each side: a field's border and antialiasing must not keep a digit's edge.
      const x0 = Math.max(0, Math.floor((left - area.x) * scale) - 2), x1 = Math.min(width, Math.ceil((left + boxWidth - area.x) * scale) + 2);
      const y0 = Math.max(0, Math.floor((top - area.y) * scale) - 2), y1 = Math.min(height, Math.ceil((top + boxHeight - area.y) * scale) + 2);
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const i = (y * width + x) * 4;
        data[i] = data[i + 1] = data[i + 2] = 0;
        data[i + 3] = 255;
      }
    }
    return encodePng(data, width, height).toString("base64");
  } finally {
    data.fill(0);
    png.fill(0);
  }
}

// Two QR codes on one screen hide both from a whole-frame jsQR (six finder patterns): tiles of this side, overlapping by half,
// each hold one QR up to half their side on its own. shortcut: two QRs both over QR_TILE / 2 px on one screen stay unseen; add a larger tile if needed.
const QR_TILE = 480;

/** The corners (top left, top right, bottom left, bottom right) of a QR code jsQR reads in the frame, else in one of its tiles. */
function findQr(data: Uint8ClampedArray, width: number, height: number): Array<{ x: number; y: number }> | null {
  // jsqr is CommonJS: NodeNext types its default as the module, whose own `default` is jsQR at runtime too.
  const corners = (code: ReturnType<typeof jsqr.default>, left = 0, top = 0) => code && [code.location.topLeftCorner, code.location.topRightCorner,
    code.location.bottomLeftCorner, code.location.bottomRightCorner].map(({ x, y }) => ({ x: x + left, y: y + top }));
  const whole = corners(jsqr.default(data, width, height));
  if (whole || (width <= QR_TILE && height <= QR_TILE)) return whole;
  const side = (length: number) => Math.min(QR_TILE, length), starts = (length: number) => {
    const list: number[] = [];
    for (let start = 0; ; start += QR_TILE / 2) { list.push(Math.min(start, length - side(length))); if (start + side(length) >= length) return list; }
  };
  const tileWidth = side(width), tileHeight = side(height), tile = new Uint8ClampedArray(tileWidth * tileHeight * 4);
  try {
    for (const top of starts(height)) for (const left of starts(width)) {
      for (let y = 0; y < tileHeight; y++) tile.set(data.subarray(((top + y) * width + left) * 4, ((top + y) * width + left + tileWidth) * 4), y * tileWidth * 4);
      const found = corners(jsqr.default(tile, tileWidth, tileHeight), left, top);
      if (found) return found;
    }
    return null;
  } finally { tile.fill(0); }
}

/** An 8-bit RGBA PNG of these pixels (filter 0 on every row). */
export function encodePng(data: Uint8ClampedArray, width: number, height: number): Buffer {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) raw.set(data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  const chunk = (type: string, body: Buffer) => {
    const typed = Buffer.concat([Buffer.from(type, "latin1"), body]);
    const head = Buffer.alloc(4), tail = Buffer.alloc(4);
    head.writeUInt32BE(body.length);
    tail.writeUInt32BE(crc32(typed));
    return Buffer.concat([head, typed, tail]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const idat = deflateSync(raw);
  raw.fill(0);
  return Buffer.concat([PNG_SIGNATURE, chunk("IHDR", header), chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0))]);
}
