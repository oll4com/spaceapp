import { PDFDocument } from "pdf-lib";

// The Studio's Export menu (Design plan clipboard:eomyn4R-tqpn stage 13): a template design drawn again from the text it keeps,
// as a download only. An export is no asset type, like the .ico the browser builds.

export const DESIGN_EXPORTS = {
  pdf: { render: { format: "pdf" }, mimeType: "application/pdf", suffix: ".pdf" },
  png2x: { render: { format: "png", scale: 2 }, mimeType: "image/png", suffix: "-2x.png" },
  transparent: { render: { format: "png", transparent: true }, mimeType: "image/png", suffix: "-transparent.png" }
} as const;
export type DesignExportKind = keyof typeof DESIGN_EXPORTS;
export const DESIGN_EXPORT_KINDS = Object.keys(DESIGN_EXPORTS) as [DesignExportKind, ...DesignExportKind[]];

/** One PDF of the first page of each file, in order (a carousel's pages). */
export async function mergePdfs(files: Buffer[]): Promise<Buffer> {
  const out = await PDFDocument.create();
  for (const file of files) for (const page of await out.copyPages(await PDFDocument.load(file), [0])) out.addPage(page);
  return Buffer.from(await out.save());
}
