import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

export const maxPages = 4;
export class PdfSizeLimit extends Error {}
export class PageLimit extends Error {}

export async function pdfPages(file: File): Promise<Blob[]> {
  if (file.size > 20 * 1024 ** 2) throw new PdfSizeLimit();
  const pdf = await import("pdfjs-dist");
  pdf.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = pdf.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    useWasm: false,
    disableFontFace: true,
  });
  try {
    const doc = await task.promise;
    if (doc.numPages > maxPages) throw new PageLimit();
    const pages: Blob[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 2400 / Math.max(size.width, size.height) });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, viewport }).promise;
      pages.push(await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error()), "image/jpeg", 0.94)));
      canvas.width = canvas.height = 0;
      page.cleanup();
    }
    return pages;
  } finally {
    await task.destroy();
  }
}
