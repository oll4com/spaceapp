import { getSpaceRuntime } from "../../runtime/SpaceRuntime.js";
import { LIVE_IMAGE_MAX_DATA_URL_CHARS } from "./live-real-view.js";

const abortError = () => new DOMException("Capture cancelled.", "AbortError");
function waitForFrame(video: HTMLVideoElement, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    let playing = false;
    const clean = () => {
      clearTimeout(timer);
      for (const event of ["loadeddata", "canplay", "playing", "resize"]) video.removeEventListener(event, check);
      signal.removeEventListener("abort", abort);
    };
    const abort = () => { clean(); reject(abortError()); };
    const check = () => {
      if (signal.aborted) return abort();
      if (playing && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) { clean(); resolve(); }
    };
    const timer = setTimeout(() => { clean(); reject(new Error("The selected capture source did not produce a video frame.")); }, 5000);
    for (const event of ["loadeddata", "canplay", "playing", "resize"]) video.addEventListener(event, check);
    signal.addEventListener("abort", abort, { once: true });
    void Promise.resolve().then(() => video.play()).then(() => { playing = true; check(); }, error => { clean(); reject(error); });
    check();
  });
}

// Called only from the operator's camera/Screen action. No provider request,
// synthetic DOM rendering or programmatic permission bypass occurs here.
export const LIVE_SCREEN_UNSUPPORTED = "Screen sharing is not available here. Use Camera, or the snip tool for a still of the page.";
export async function captureLiveVisual(source: "camera" | "screen", signal: AbortSignal) {
  if (signal.aborted) throw abortError();
  const platform = getSpaceRuntime().platform;
  // SpaceApp Android's WebView has no screen sharing (getDisplayMedia); its snip tool captures the page natively.
  if (source === "screen" && !platform.displayMediaSupported) throw new Error(LIVE_SCREEN_UNSUPPORTED);
  let stream: MediaStream | undefined;
  let video: HTMLVideoElement | undefined;
  try {
    stream = source === "camera"
      ? await platform.getUserMedia({ video: true, audio: false })
      : await platform.getDisplayMedia({ video: true, audio: false });
    if (signal.aborted) throw abortError();
    const track = stream.getVideoTracks()[0];
    if (!track || track.readyState === "ended") throw new Error("No active video track was selected.");
    video = document.createElement("video");
    video.srcObject = stream; video.muted = true; video.playsInline = true;
    await waitForFrame(video, signal);
    if (signal.aborted) throw abortError();
    if (stream.getVideoTracks()[0]?.readyState === "ended") throw new Error("The selected capture source was closed.");
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image capture is unavailable in this browser.");
    // Smaller and lighter encodings are tried until the image fits the voice relay's 64 KB message limit.
    let dataUrl = "";
    for (const [width, height, quality] of [[1280, 720, 0.82], [1280, 720, 0.6], [960, 540, 0.6], [640, 360, 0.5], [480, 270, 0.4]] as const) {
      const scale = Math.min(1, width / video.videoWidth, height / video.videoHeight);
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      dataUrl = canvas.toDataURL("image/jpeg", quality);
      if (dataUrl.length <= LIVE_IMAGE_MAX_DATA_URL_CHARS) break;
    }
    // format: mime
    if (!dataUrl.startsWith("data:image/jpeg;base64,") || dataUrl.length > LIVE_IMAGE_MAX_DATA_URL_CHARS) {
      throw new Error("The selected capture source did not produce an image.");
    }
    return { type: "image" as const, dataUrl, filename: `${source}-capture.jpg` };
  } finally {
    // Also runs after cancellation, missing canvas, video.play errors and late
    // permission resolution after unmount. Stop every track, not only video[0].
    stream?.getTracks().forEach(track => { try { track.stop(); } catch { /* best-effort: nothing to do if it fails */ } });
    if (video) { try { video.pause(); } catch { /* best-effort: nothing to do if it fails */ } video.srcObject = null; }
  }
}
