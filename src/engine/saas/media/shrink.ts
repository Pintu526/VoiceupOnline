// Makes a picture small enough on the person's own device, before anything is sent. Location and camera details in a photo are left behind,
// because the picture is drawn again.
export interface Ready { mime: string; content: string; small?: string }
export const base64 = async (blob: Blob) => { const bytes = new Uint8Array(await blob.arrayBuffer()); let text = ""; for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(text); };
export const dataUrl = (mime: string, content: string) => `data:${mime};base64,${content}`;
export const kindOf = (content: string) => content.startsWith("UklGR") ? "image/webp" : content.startsWith("/9j/") ? "image/jpeg" : "image/png";
/** The size a picture is drawn at: never larger than it was. */
export const fitted = (width: number, height: number, most: number) => { const k = Math.min(1, most / Math.max(width, height)); return [Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k))] as const; };

async function drawn(image: ImageBitmap, most: number, limit: number): Promise<Blob> {
  for (let side = most; side >= 80; side = Math.round(side * .75)) {
    const canvas = document.createElement("canvas"); [canvas.width, canvas.height] = fitted(image.width, image.height, side);
    const pen = canvas.getContext("2d"); if (!pen) break;
    pen.fillStyle = "#fff"; pen.fillRect(0, 0, canvas.width, canvas.height); pen.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [.84, .7, .55]) { const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", quality)); if (blob && blob.size <= limit) return blob; }
  }
  throw new Error("invalid_file");
}
export async function shrinkPicture(file: Blob): Promise<Ready> {
  if (file.size > 40e6) throw new Error("file_too_large");
  let image: ImageBitmap; try { image = await createImageBitmap(file); } catch { throw new Error("invalid_file"); }
  try { const [large, small] = [await drawn(image, 1400, 500000), await drawn(image, 420, 60000)]; return { mime: "image/jpeg", content: await base64(large), small: await base64(small) }; } finally { image.close(); }
}
export async function asIs(file: File, kinds: readonly string[], most: number): Promise<Ready> {
  if (!kinds.includes(file.type)) throw new Error("invalid_file"); if (file.size > most) throw new Error("file_too_large");
  return { mime: file.type, content: await base64(file) };
}
