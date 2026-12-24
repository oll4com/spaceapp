import type { FileHandle } from "node:fs/promises";
import { promisify } from "node:util";
import { imageDimensions } from "./design/images.js";
import { execFile } from "./safe-child-process.js";

const execFileAsync = promisify(execFile);

/** Sharp at 2x in the widest tile that shows it (a Shared card on the Nous page, 11rem high). */
const THUMBNAIL_EDGE = 640;
/** Technical: about 256 MB decoded; a 50 MP phone photo fits. A larger image gets no thumbnail, its preview still opens whole. */
const THUMBNAIL_MAX_PIXELS = 64_000_000;
/** Without ffmpeg the image is decoded inside the API process: a 12 MP phone photo fits, a larger one gets no thumbnail. */
const SKIA_MAX_PIXELS = 16_000_000;
const SKIA_MAX_BYTES = 25 * 1024 * 1024;
/** A size header sits in the first bytes; a JPEG's comes after its EXIF and colour profile. */
const HEADER_BYTES = 1024 * 1024;
/** Technical: a list asks for every visible tile at once, the rest wait their turn. */
const AT_ONCE = 4;

/** ffmpeg's filter for a longer edge of at most `edge` px. */
export const scaleFilter = (edge: number) => `scale='if(gt(iw,ih),min(${edge},iw),-2)':'if(gt(iw,ih),-2,min(${edge},ih))'`;

/** An image without ffmpeg: longer edge at most `edge` px, on white (a PNG's transparency), as JPEG. */
export async function skiaJpeg(bytes: Buffer, edge: number): Promise<Buffer> {
  // shortcut: @napi-rs/canvas comes as pdfjs-dist's optional dependency; declare it in apps/api if pdfjs-dist ever drops it.
  const { createCanvas, loadImage } = await import("@napi-rs/canvas");
  const image = await loadImage(bytes);
  const scale = Math.min(1, edge / Math.max(image.width, image.height));
  const canvas = createCanvas(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.encode("jpeg", 85);
}

let running = 0;
const waiting: Array<() => void> = [];

/** A small JPEG of an opened PNG, JPEG, WebP or GIF, on white; null when it cannot be read or is too large to decode, or `gone` says nobody waits for it any more. */
export async function imageThumbnail(handle: FileHandle, openedPath: string, gone = () => false, ffmpeg = "/usr/bin/ffmpeg"): Promise<Buffer | null> {
  if (running >= AT_ONCE) await new Promise<void>((resolve) => waiting.push(resolve));
  else running += 1;
  try {
    if (gone()) return null;
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEADER_BYTES), 0, HEADER_BYTES, 0);
    const size = imageDimensions(buffer.subarray(0, bytesRead));
    if (!size || size.width * size.height > THUMBNAIL_MAX_PIXELS) return null;
    const onWhite = "format=rgba,split[bg][fg];[bg]drawbox=c=white:t=fill:replace=1[w];[w][fg]overlay=format=rgb,format=yuvj420p";
    try {
      const { stdout } = await execFileAsync(ffmpeg, ["-v", "error", "-nostdin", "-i", openedPath, "-frames:v", "1",
        "-vf", `${scaleFilter(THUMBNAIL_EDGE)},${onWhite}`, "-q:v", "3", "-f", "image2pipe", "-c:v", "mjpeg", "pipe:1"], { encoding: "buffer", timeout: 15_000 });
      return stdout.length ? stdout : null;
    } catch (error) {
      // Only a missing ffmpeg (a Nous Cloud box, the desktop app): what crashed or timed out in ffmpeg is never decoded in this process.
      if ((error as NodeJS.ErrnoException).code !== "ENOENT" || size.width * size.height > SKIA_MAX_PIXELS || (await handle.stat()).size > SKIA_MAX_BYTES) return null;
      return await skiaJpeg(await handle.readFile(), THUMBNAIL_EDGE);
    }
  } catch {
    return null;
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }
}
