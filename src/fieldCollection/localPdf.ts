// Browser-only local PDF helpers (jsPDF is already a dependency). No network I/O.
export const MAX_LOCAL_PAGE_BYTES = 52_428_800;

async function loadImage(file: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("image_decode_failed"));
      img.src = url;
    });
  } finally { URL.revokeObjectURL(url); }
}

/** Combine captured page images, in capture order, into one multipage PDF. Originals are not modified. */
export async function buildPdfFromImages(pages: Blob[], fileName = "signature-sheets.pdf"): Promise<File> {
  if (!pages.length) throw new Error("no_pages");
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ unit: "pt", format: "a4", compress: true });
  const pw = pdf.internal.pageSize.getWidth();
  const ph = pdf.internal.pageSize.getHeight();
  for (let i = 0; i < pages.length; i += 1) {
    const img = await loadImage(pages[i]);
    if (i > 0) pdf.addPage("a4", img.naturalWidth > img.naturalHeight ? "landscape" : "portrait");
    else if (img.naturalWidth > img.naturalHeight) { pdf.deletePage(1); pdf.addPage("a4", "landscape"); }
    const w = pdf.internal.pageSize.getWidth(); const h = pdf.internal.pageSize.getHeight();
    const scale = Math.min(w / img.naturalWidth, h / img.naturalHeight);
    const dw = img.naturalWidth * scale; const dh = img.naturalHeight * scale;
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
    canvas.getContext("2d")!.drawImage(img, 0, 0);
    pdf.addImage(canvas.toDataURL("image/jpeg", 0.92), "JPEG", (w - dw) / 2, (h - dh) / 2, dw, dh, undefined, "FAST");
    void pw; void ph;
  }
  return new File([pdf.output("blob")], fileName, { type: "application/pdf" });
}

/** Blank 20-row signature form: serial | name | mobile | signature. Name and mobile are the mandatory columns. */
export async function buildBlankSignatureForm(title: string, rows = 20): Promise<File> {
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ unit: "pt", format: "a4", compress: true });
  const w = pdf.internal.pageSize.getWidth();
  const margin = 36;
  pdf.setFontSize(14); pdf.text(title.slice(0, 80), margin, 40);
  pdf.setFontSize(9);
  pdf.text("Village / Panchayat: ________________  Block: ________________  District: ________________  State: ________", margin, 60);
  pdf.text("Collector name: ________________  Date: ____________   (Name and Mobile are required; other details optional)", margin, 74);
  const top = 90; const rowH = (pdf.internal.pageSize.getHeight() - top - 40) / (rows + 1);
  const cols = [0.07, 0.40, 0.23, 0.30].map(f => f * (w - 2 * margin));
  const heads = ["No.", "Full name", "Mobile (10 digits)", "Signature"];
  let x = margin;
  pdf.setLineWidth(0.8);
  for (let r = 0; r <= rows; r += 1) {
    const y = top + r * rowH;
    pdf.line(margin, y, w - margin, y);
    if (r === 0) { x = margin; cols.forEach((cw, i) => { pdf.text(heads[i], x + 4, y + rowH * 0.65); x += cw; }); }
    else pdf.text(String(r), margin + 4, y + rowH * 0.65);
  }
  pdf.line(margin, top + (rows + 1) * rowH, w - margin, top + (rows + 1) * rowH);
  x = margin;
  for (let c = 0; c <= cols.length; c += 1) { pdf.line(x, top, x, top + (rows + 1) * rowH); x += cols[c] ?? 0; }
  return new File([pdf.output("blob")], "blank-signature-form.pdf", { type: "application/pdf" });
}

export function triggerDownload(file: File): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url; a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
