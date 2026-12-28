import type { Body, Meta, UppyFile } from "@uppy/core";

export interface UppyUploadResult { saved: number; failed: Array<{ name: string; message: string }> }

/**
 * Files pane uploads through Uppy (plan clipboard:uY7PO19Wt0Ke): one request per file to the same /api/files/upload, with total
 * progress and Uppy's retry when the server is busy; loaded on the first upload only.
 */
export async function uploadFilesWithUppy(options: {
  files: File[]; targetDir: string; mode: "admin" | "user"; headers: Record<string, string>; endpoint?: string; onProgress?(percent: number): void;
}): Promise<UppyUploadResult> {
  const [{ default: Uppy }, { default: XHRUpload }] = await Promise.all([import("@uppy/core"), import("@uppy/xhr-upload")]);
  const uppy = new Uppy<Meta, Body>({ autoProceed: false, allowMultipleUploadBatches: false, meta: { targetDir: options.targetDir, mode: options.mode } });
  uppy.use(XHRUpload, {
    endpoint: options.endpoint ?? "/api/files/upload", fieldName: "files", formData: true, withCredentials: true, headers: options.headers,
    allowedMetaFields: ["targetDir", "mode"], limit: 3,
    shouldRetry: busy,
    // The server's own message ({ error }) instead of Uppy's generic one.
    onAfterResponse: (xhr) => { if (xhr.status >= 400 && !busy(xhr)) throw new Error(serverError(xhr) ?? `Upload failed (HTTP ${xhr.status})`); }
  });
  const onProgress = (percent: number) => options.onProgress?.(percent);
  uppy.on("progress", onProgress);
  try {
    for (const file of options.files) uppy.addFile({ name: file.name, type: file.type, data: file, source: "Local" });
    const result = await uppy.upload();
    return {
      saved: result?.successful?.length ?? 0,
      failed: (result?.failed ?? []).map((file: UppyFile<Meta, Body>) => ({ name: file.name ?? "file", message: uploadErrorMessage(file) }))
    };
  } finally {
    uppy.off("progress", onProgress); // Uppy still sends a delayed 0% after destroy, which left "Uploading… 0%" on screen
    uppy.destroy();
  }
}

const busy = (xhr: XMLHttpRequest) => xhr.status === 429 || xhr.status === 503;

function serverError(xhr: XMLHttpRequest): string | null {
  try {
    const { error } = JSON.parse(xhr.responseText) as { error?: string | { message?: string } };
    return (typeof error === "string" ? error : error?.message) ?? null;
  } catch { return null; }
}

function uploadErrorMessage(file: UppyFile<Meta, Body>): string {
  return typeof file.error === "string" && file.error ? file.error : "Upload failed";
}
