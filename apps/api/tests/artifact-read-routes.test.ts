import Fastify from "fastify";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { mkdtemp, mkdir, open, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { InMemorySpaceStore } from "@space/runtime";
import { registerArtifactReadRoutes } from "../src/artifact-read-routes.js";
import { FilesystemError } from "../src/filesystem-error.js";
import { withPngMetadata } from "../src/design/images.js";
import { imageThumbnail } from "../src/image-thumbnail.js";
import { pngOf } from "./fixtures/design-png.js";

let app: ReturnType<typeof Fastify>;
let root: string;
let store: InMemorySpaceStore;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "artifact-routes-"));
  await mkdir(join(root, "browser-evidence", "fixture"), { recursive: true });
  store = new InMemorySpaceStore();
  app = Fastify();
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof FilesystemError) return reply.status(error.statusCode).send({ code: error.code });
    return reply.send(error);
  });
  registerArtifactReadRoutes(app, { store, artifactRoot: root, routeOptions: {},
    readText: async (data, filename) => ({ status: "FULL", reason: null, text: `${filename}: ${data.length} bytes read` }) });
});
afterEach(async () => { await app.close(); await rm(root, { recursive: true, force: true }); });

function artifact(filename: string, mimeType: string, agentFile = false) {
  return store.createArtifact({ roomId: null, kind: "EXPORT", mimeType,
    storageUri: agentFile ? `space-artifact://agent-files/room_fixture/pane_fixture/session_fixture/2026-10-03/${filename}`
      : `space-artifact://browser-evidence/fixture/${filename}`, byteSize: 7, sha256: "a".repeat(64),
    metadata: agentFile ? { collection: "AGENT_FILES", originalFilename: filename } : {} }).artifact;
}

it("registers paginated artifact reads without the application bootstrap", async () => {
  artifact("one.txt", "text/plain"); artifact("two.txt", "text/plain");
  const response = await app.inject("/api/artifacts?page=2&pageSize=1");
  expect(response.statusCode).toBe(200);
  expect(response.json().data).toHaveLength(1);
  expect(response.json().pagination).toEqual({ page: 2, pageSize: 1, totalItems: 2, totalPages: 2 });
});

it("keeps active content as a sandboxed attachment and rejects symlink reads", async () => {
  const file = artifact("active.html", "text/html");
  await writeFile(join(root, "browser-evidence", "fixture", "active.html"), "<script>1</script>");
  const url = `/api/artifacts/${encodeURIComponent(file.id)}/file`;
  const response = await app.inject(url);
  expect(response.statusCode).toBe(200);
  expect(response.headers["content-disposition"]).toMatch(/^attachment;/);
  expect(response.headers["content-security-policy"]).toContain("sandbox");
  expect(response.headers["x-content-type-options"]).toBe("nosniff");
  expect(response.headers["cache-control"]).toBe("private, no-store");
  await rm(join(root, "browser-evidence", "fixture", "active.html"));
  await writeFile(join(root, "sentinel.txt"), "sentinel");
  await symlink(join(root, "sentinel.txt"), join(root, "browser-evidence", "fixture", "active.html"));
  expect((await app.inject(url)).statusCode).toBe(403);
});

it("lets the browser cache video files too: the Media dock re-read every tile's ranges (PROBLEMS Π6)", async () => {
  const file = artifact("clip.mp4", "video/mp4");
  await writeFile(join(root, "browser-evidence", "fixture", "clip.mp4"), "mp4");
  const response = await app.inject(`/api/artifacts/${encodeURIComponent(file.id)}/file`);
  expect(response.headers["cache-control"]).toBe("private, max-age=86400, stale-while-revalidate=604800");
});

it("lets the browser cache image files, whose bytes never change", async () => {
  const file = artifact("photo.png", "image/png");
  await writeFile(join(root, "browser-evidence", "fixture", "photo.png"), "png");
  const response = await app.inject(`/api/artifacts/${encodeURIComponent(file.id)}/file`);
  expect(response.statusCode).toBe(200);
  expect(response.headers["cache-control"]).toBe("private, max-age=86400, stale-while-revalidate=604800");
  expect(response.headers["content-security-policy"]).toContain("sandbox");
  // A file link that is not an Agent File (an App Studio preview) checks /file with HEAD before it opens it (AgentFileLinks.tsx).
  expect((await app.inject({ method: "HEAD", url: `/api/artifacts/${encodeURIComponent(file.id)}/file` })).statusCode).toBe(200);
});

it("serves byte ranges of a video so a player can scrub it (Video pane, 2026-10-21)", async () => {
  const file = artifact("clip.mp4", "video/mp4");
  await writeFile(join(root, "browser-evidence", "fixture", "clip.mp4"), "0123456789");
  const whole = await app.inject(`/api/artifacts/${encodeURIComponent(file.id)}/file`);
  expect(whole.statusCode).toBe(200);
  expect(whole.headers["accept-ranges"]).toBe("bytes");
  expect(whole.headers["content-length"]).toBe("10");
  const part = await app.inject({ url: `/api/artifacts/${encodeURIComponent(file.id)}/file`, headers: { range: "bytes=2-5" } });
  expect(part.statusCode).toBe(206);
  expect(part.headers["content-range"]).toBe("bytes 2-5/10");
  expect(part.body).toBe("2345");
  const tail = await app.inject({ url: `/api/artifacts/${encodeURIComponent(file.id)}/file`, headers: { range: "bytes=-3" } });
  expect([tail.statusCode, tail.body]).toEqual([206, "789"]);
  const open = await app.inject({ url: `/api/artifacts/${encodeURIComponent(file.id)}/file`, headers: { range: "bytes=8-" } });
  expect([open.statusCode, open.headers["content-range"], open.body]).toEqual([206, "bytes 8-9/10", "89"]);
  expect((await app.inject({ url: `/api/artifacts/${encodeURIComponent(file.id)}/file`, headers: { range: "bytes=20-30" } })).statusCode).toBe(416);
});

it("previews an Agent Files video in byte ranges, so a long YouTube download plays and seeks at once", async () => {
  const file = artifact("talk.mp4", "video/mp4", true);
  const directory = join(root, "agent-files", "room_fixture", "pane_fixture", "session_fixture", "2026-10-03");
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "talk.mp4"), "0123456789");
  const url = `/api/artifacts/${encodeURIComponent(file.id)}/preview`;
  const whole = await app.inject(url);
  expect([whole.statusCode, whole.headers["accept-ranges"], whole.headers["content-type"], whole.body]).toEqual([200, "bytes", "video/mp4", "0123456789"]);
  const part = await app.inject({ url, headers: { range: "bytes=4-" } });
  expect([part.statusCode, part.headers["content-range"], part.body]).toEqual([206, "bytes 4-9/10", "456789"]);
  expect((await app.inject({ url, headers: { range: "bytes=10-" } })).statusCode).toBe(416);
});

it("preserves plain text preview and forced Agent File download", async () => {
  const file = artifact("note.txt", "text/plain", true);
  const directory = join(root, "agent-files", "room_fixture", "pane_fixture", "session_fixture", "2026-10-03");
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "note.txt"), "content");
  const preview = await app.inject(`/api/artifacts/${encodeURIComponent(file.id)}/preview`);
  expect(preview.statusCode).toBe(200);
  expect(preview.body).toBe("content");
  expect(preview.headers["x-space-preview-truncated"]).toBe("false");
  expect(preview.headers["content-type"]).toContain("text/plain");
  const download = await app.inject(`/api/artifacts/${encodeURIComponent(file.id)}/download`);
  expect(download.statusCode).toBe(200);
  expect(download.headers["content-disposition"]).toContain('attachment; filename="note.txt";');
  expect(download.headers["content-disposition"]).toContain("filename*=UTF-8''note.txt");
  expect(download.body).toBe("content");
});

it("gives an Office Agent File's text with ?text=1 for the Nous app's preview (plan pmNfryW0N_6D), and nothing else's", async () => {
  const directory = join(root, "agent-files", "room_fixture", "pane_fixture", "session_fixture", "2026-10-03");
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "prices.xlsx"), "xlsx-bytes");
  await writeFile(join(directory, "note.txt"), "content");
  const sheet = artifact("prices.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", true);
  const text = await app.inject(`/api/artifacts/${encodeURIComponent(sheet.id)}/preview?text=1`);
  expect(text.statusCode).toBe(200);
  expect(text.headers["content-type"]).toContain("text/plain");
  expect(text.body).toBe("prices.xlsx: 10 bytes read");
  expect((await app.inject(`/api/artifacts/${encodeURIComponent(artifact("note.txt", "text/plain", true).id)}/preview?text=1`)).body).toBe("content");
});

it("serves an Agent Files HTML file whole as a sandboxed page on request, its text otherwise (operator nous_msg:709c40fa)", async () => {
  const file = artifact("rating-trial.html", "text/html", true);
  const directory = join(root, "agent-files", "room_fixture", "pane_fixture", "session_fixture", "2026-10-03");
  await mkdir(directory, { recursive: true });
  const page = `<script>${"x".repeat(600 * 1024)}</script>`;
  await writeFile(join(directory, "rating-trial.html"), page);
  const url = `/api/artifacts/${encodeURIComponent(file.id)}/preview`;
  const shown = await app.inject(`${url}?view=page`);
  expect([shown.statusCode, shown.headers["content-type"], shown.headers["content-disposition"], shown.body.length])
    .toEqual([200, "text/html; charset=utf-8", "inline", page.length]);
  // Its own CSP: the page runs scripts in an opaque origin, never Space's, and only Space may frame it.
  const csp = String(shown.headers["content-security-policy"]);
  expect(csp).toMatch(/^sandbox allow-scripts allow-forms allow-downloads allow-modals;/);
  expect(csp).not.toContain("allow-same-origin");
  expect(csp).toContain("frame-ancestors 'self'");
  const source = await app.inject(url);
  expect([source.headers["content-type"], source.headers["x-space-preview-truncated"]]).toEqual(["text/plain; charset=utf-8", "true"]);
  // Only an HTML file runs: a text file asked as a page is still its text.
  const note = artifact("note.txt", "text/plain", true);
  await writeFile(join(directory, "note.txt"), "<script>1</script>");
  expect((await app.inject(`/api/artifacts/${encodeURIComponent(note.id)}/preview?view=page`)).headers["content-type"]).toContain("text/plain");
});

it("serves an Agent File download in resumable byte ranges, so a phone's dropped 69 MB download picks up where it stopped (13/11)", async () => {
  const file = artifact("nous.apk", "application/vnd.android.package-archive", true);
  const directory = join(root, "agent-files", "room_fixture", "pane_fixture", "session_fixture", "2026-10-03");
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "nous.apk"), "0123456789");
  const url = `/api/artifacts/${encodeURIComponent(file.id)}/download`;
  const whole = await app.inject(url);
  expect([whole.statusCode, whole.headers["accept-ranges"], whole.headers["content-length"], whole.headers.etag, whole.body])
    .toEqual([200, "bytes", "10", `"${"a".repeat(64)}"`, "0123456789"]);
  expect(whole.headers["content-disposition"]).toMatch(/^attachment; filename="nous.apk";/);
  expect(whole.headers["last-modified"]).toBeTruthy();
  const resumed = await app.inject({ url, headers: { range: "bytes=4-", "if-range": whole.headers.etag as string } });
  expect([resumed.statusCode, resumed.headers["content-range"], resumed.body]).toEqual([206, "bytes 4-9/10", "456789"]);
  // A validator that no longer matches gets the whole file, never a splice of two versions.
  const stale = await app.inject({ url, headers: { range: "bytes=4-", "if-range": '"stale"' } });
  expect([stale.statusCode, stale.body]).toEqual([200, "0123456789"]);
});

it("answers the Details dialog: an image's measured size and the metadata a design PNG carries inside", async () => {
  const design = { formatId: "linkedin", width: 1200, height: 627, description: "6 AI models played chess. Zero checkmates.", madeBy: { by: "AGENT", runtimeId: "cli:claude", model: "claude-opus-5-5" } };
  const png = artifact("design-linkedin.png", "image/png");
  await writeFile(join(root, "browser-evidence", "fixture", "design-linkedin.png"),
    withPngMetadata(pngOf(1200, 627), { Description: design.description, Software: "SpaceApp Design", "spaceapp:design": JSON.stringify(design) }));
  const response = await app.inject(`/api/artifacts/${encodeURIComponent(png.id)}/metadata`);
  expect(response.statusCode).toBe(200);
  expect(response.json()).toMatchObject({
    artifact: { id: png.id, filename: expect.stringMatching(/\.png$/), mimeType: "image/png", sha256: "a".repeat(64) },
    image: { width: 1200, height: 627 },
    embedded: { Description: design.description, Software: "SpaceApp Design" },
    design: { formatId: "linkedin", madeBy: { by: "AGENT", runtimeId: "cli:claude", model: "claude-opus-5-5" } }
  });

  // A JPEG has its size and nothing inside; a text file is not read; a deleted artifact is gone.
  const jpeg = artifact("photo.jpg", "image/jpeg");
  const sof = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x73, 0x04, 0xb0, 0x03, 0, 0, 0, 0, 0, 0, 0, 0]);
  await writeFile(join(root, "browser-evidence", "fixture", "photo.jpg"), sof);
  expect((await app.inject(`/api/artifacts/${encodeURIComponent(jpeg.id)}/metadata`)).json()).toMatchObject({ image: { width: 1200, height: 627 }, embedded: {}, design: null });
  const note = artifact("note.txt", "text/plain");
  expect((await app.inject(`/api/artifacts/${encodeURIComponent(note.id)}/metadata`)).json()).toMatchObject({ image: null, embedded: {}, design: null });
  // A studio's artifact names its pane and request: a Needs you card's "Open in Design" goes there (plan clipboard:T2uboz26Oh3q S3).
  const made = store.createArtifact({ roomId: null, paneId: "pane_design", kind: "IMAGE", mimeType: "text/plain", storageUri: "space-artifact://browser-evidence/fixture/made.txt",
    byteSize: 7, sha256: "a".repeat(64), metadata: { source: "DESIGN", requestId: "dreq_1" } }).artifact;
  expect((await app.inject(`/api/artifacts/${encodeURIComponent(made.id)}/metadata`)).json().artifact).toMatchObject({ paneId: "pane_design", metadata: { source: "DESIGN", requestId: "dreq_1" } });
  store.deleteArtifact(png.id);
  expect((await app.inject(`/api/artifacts/${encodeURIComponent(png.id)}/metadata`)).statusCode).toBeGreaterThanOrEqual(400);
});

it("gives an Agent File image's small JPEG with ?thumb=1, turned by its EXIF and on white, or an error, never the whole file", async () => {
  const directory = join(root, "agent-files", "room_fixture", "pane_fixture", "session_fixture", "2026-10-03");
  await mkdir(directory, { recursive: true });
  const thumb = async (name: string, mimeType: string, bytes: Buffer | string) => {
    const file = artifact(name, mimeType, true);
    await writeFile(join(directory, name), bytes);
    return app.inject(`/api/artifacts/${encodeURIComponent(file.id)}/preview?thumb=1`);
  };
  const canvas = createCanvas(1600, 800);
  const context = canvas.getContext("2d");
  context.fillStyle = "#00f";
  context.fillRect(800, 0, 800, 800);
  const pixels = async (body: Buffer) => {
    const image = await loadImage(body);
    const drawn = createCanvas(image.width, image.height).getContext("2d");
    drawn.drawImage(image, 0, 0);
    const at = (x: number, y: number) => [...drawn.getImageData(x, y, 1, 1).data].slice(0, 3).map((value) => Math.round(value / 255));
    return { size: [image.width, image.height], first: at(5, 5), last: at(image.width - 5, image.height - 5) };
  };

  const png = await thumb("logo.png", "image/png", canvas.toBuffer("image/png"));
  expect([png.statusCode, png.headers["content-type"], png.headers["cache-control"]]).toEqual([200, "image/jpeg", "private, max-age=86400, stale-while-revalidate=604800"]);
  expect(png.headers["content-disposition"]).toContain('inline; filename="logo.jpg"');
  expect(await pixels(png.rawPayload)).toEqual({ size: [640, 320], first: [1, 1, 1], last: [0, 0, 1] });

  const jpeg = canvas.toBuffer("image/jpeg");
  const exif = Buffer.concat([Buffer.from([0xff, 0xe1, 0, 34]), Buffer.from("Exif\0\0II*\0", "latin1"), Buffer.from("08000000010012010300010000000600000000000000", "hex")]);
  const turned = await thumb("phone.jpg", "image/jpeg", Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)]));
  expect((await pixels(turned.rawPayload)).size).toEqual([320, 640]);

  // A Nous Cloud box or the desktop app has no ffmpeg: the same picture from Skia, within the API process's own smaller limit.
  const without = async (name: string, gone = () => false, ffmpeg = join(root, "no-ffmpeg")) => {
    const handle = await open(join(directory, name));
    try { return await imageThumbnail(handle, join(directory, name), gone, ffmpeg); } finally { await handle.close(); }
  };
  expect(await pixels((await without("logo.png"))!)).toEqual({ size: [640, 320], first: [1, 1, 1], last: [0, 0, 1] });
  expect((await pixels((await without("phone.jpg"))!)).size).toEqual([320, 640]);
  await writeFile(join(directory, "large.png"), createCanvas(5000, 4000).toBuffer("image/png"));
  expect(await without("large.png")).toBeNull();
  // An ffmpeg that fails, or ends well without a picture, gives no thumbnail; a tile that left the screen costs no decoding.
  expect([await without("logo.png", undefined, "/bin/false"), await without("logo.png", undefined, "/bin/true"), await without("logo.png", () => true)]).toEqual([null, null, null]);
  // More than run at once: each waits its turn, and failures give theirs back.
  const many = await Promise.all(Array.from({ length: 12 }, (_, index) => without("logo.png", () => index % 2 === 0)));
  expect(many.map(Boolean)).toEqual(many.map((_, index) => index % 2 === 1));

  for (const [name, mimeType, bytes] of [["broken.png", "image/png", "not a picture"], ["cut.png", "image/png", pngOf(20, 20).subarray(0, 40)],
    ["huge.png", "image/png", pngOf(20_000, 20_000)], ["photo.heic", "image/heic", "ftypheic"], ["note.txt", "text/plain", "content"]] as const) {
    const refused = await thumb(name, mimeType, bytes);
    expect([name, refused.statusCode, refused.json().error?.code ?? refused.json().code]).toEqual([name, 422, "THUMBNAIL_UNAVAILABLE"]);
  }
});

it("checks a thumbnail like the preview: no other artifact, no deleted one", async () => {
  const other = artifact("photo.png", "image/png");
  const deleted = artifact("gone.png", "image/png", true);
  deleted.deletedAt = "2026-12-24T00:00:00.000Z";
  vi.spyOn(store, "getArtifact").mockImplementation((id) => (id === deleted.id ? deleted : other));
  for (const file of [other, deleted]) {
    const answer = await app.inject(`/api/artifacts/${encodeURIComponent(file.id)}/preview?thumb=1`);
    expect(answer.body).toContain(`Agent File ${file.id} was not found.`);
  }
});
