import type { DocumentCorners } from "./quality.ts";

const MAX_DOCUMENT_IMAGE_DIMENSION = 2400;
const DOCUMENT_JPEG_QUALITY = 0.9;

export interface DocumentPreprocessingOptions {
  crop?: DocumentCorners;
  autoEnhanceContrast?: boolean;
  deskewDegrees?: number;
}

export interface DocumentImagePreprocessor {
  readonly id: string;
  preprocess(file: File, rotationDegrees?: number, options?: DocumentPreprocessingOptions): Promise<File>;
}

const clampChannel = (value: number) => Math.max(0, Math.min(255, Math.round(value)));

function applyContrastAndShadowBalance(context: CanvasRenderingContext2D, width: number, height: number): void {
  const imageData = context.getImageData(0, 0, width, height);
  const { data } = imageData;
  const tileSize = 64;
  for (let tileY = 0; tileY < height; tileY += tileSize) {
    for (let tileX = 0; tileX < width; tileX += tileSize) {
      const right = Math.min(width, tileX + tileSize);
      const bottom = Math.min(height, tileY + tileSize);
      let sum = 0;
      let count = 0;
      for (let y = tileY; y < bottom; y += 1) {
        for (let x = tileX; x < right; x += 1) {
          const offset = (y * width + x) * 4;
          sum += data[offset] * 0.299 + data[offset + 1] * 0.587 + data[offset + 2] * 0.114;
          count += 1;
        }
      }
      const mean = count ? sum / count : 185;
      const gain = Math.max(0.85, Math.min(1.25, 185 / Math.max(70, mean)));
      for (let y = tileY; y < bottom; y += 1) {
        for (let x = tileX; x < right; x += 1) {
          const offset = (y * width + x) * 4;
          for (let ch = 0; ch < 3; ch += 1) {
            const contrasted = (data[offset + ch] - 128) * 1.08 + 128;
            data[offset + ch] = clampChannel(contrasted * gain);
          }
        }
      }
    }
  }
  context.putImageData(imageData, 0, 0);
}

export async function preprocessDocumentImage(
  file: File,
  rotationDegrees = 0,
  options: DocumentPreprocessingOptions = {}
): Promise<File> {
  if (!Number.isFinite(rotationDegrees) || rotationDegrees % 90 !== 0) {
    throw new Error("Document rotation must be a multiple of 90 degrees.");
  }
  const deskew = options.deskewDegrees ?? 0;
  if (!Number.isFinite(deskew) || Math.abs(deskew) > 15) {
    throw new Error("Deskew angle must be within [-15, +15] degrees.");
  }
  if (typeof document === "undefined" || typeof createImageBitmap === "undefined") return file;

  const image = await createImageBitmap(file);
  try {
    const normalizedRotation = ((rotationDegrees % 360) + 360) % 360;
    const needsTransform =
      normalizedRotation !== 0
      || deskew !== 0
      || Boolean(options.crop)
      || options.autoEnhanceContrast === true;
    // Keep small, already encoded captures intact when no transform is requested.
    if (!needsTransform && Math.max(image.width, image.height) <= MAX_DOCUMENT_IMAGE_DIMENSION
        && (file.type === "image/jpeg" || file.type === "image/png")) return file;

    const cropX = options.crop
      ? Math.max(0, Math.min(image.width - 2, Math.round(Math.min(options.crop.topLeft.x, options.crop.bottomLeft.x) * image.width)))
      : 0;
    const cropY = options.crop
      ? Math.max(0, Math.min(image.height - 2, Math.round(Math.min(options.crop.topLeft.y, options.crop.topRight.y) * image.height)))
      : 0;
    const cropRight = options.crop
      ? Math.max(cropX + 2, Math.min(image.width, Math.round(Math.max(options.crop.topRight.x, options.crop.bottomRight.x) * image.width)))
      : image.width;
    const cropBottom = options.crop
      ? Math.max(cropY + 2, Math.min(image.height, Math.round(Math.max(options.crop.bottomLeft.y, options.crop.bottomRight.y) * image.height)))
      : image.height;
    const regionW = cropRight - cropX;
    const regionH = cropBottom - cropY;

    const scale = Math.min(1, MAX_DOCUMENT_IMAGE_DIMENSION / Math.max(regionW, regionH));
    const sourceWidth = Math.max(1, Math.round(regionW * scale));
    const sourceHeight = Math.max(1, Math.round(regionH * scale));
    const swapDimensions = normalizedRotation === 90 || normalizedRotation === 270;
    const canvas = document.createElement("canvas");
    canvas.width = swapDimensions ? sourceHeight : sourceWidth;
    canvas.height = swapDimensions ? sourceWidth : sourceHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Document preprocessing canvas is unavailable.");

    // Transparent paper scans must not acquire a black JPEG background.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.translate(canvas.width / 2, canvas.height / 2);
    context.rotate(((normalizedRotation + deskew) * Math.PI) / 180);
    context.drawImage(image, cropX, cropY, regionW, regionH, -sourceWidth / 2, -sourceHeight / 2, sourceWidth, sourceHeight);

    if (options.autoEnhanceContrast) {
      context.setTransform(1, 0, 0, 1, 0, 0);
      applyContrastAndShadowBalance(context, canvas.width, canvas.height);
    }

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", DOCUMENT_JPEG_QUALITY)
    );
    if (!blob || blob.type !== "image/jpeg" || blob.size === 0) {
      throw new Error("Unable to encode the prepared document image.");
    }
    const baseName = file.name.replace(/\.[^.]+$/, "") || "document";
    return new File([blob], `${baseName}.jpg`, {
      type: "image/jpeg",
      lastModified: file.lastModified
    });
  } finally {
    image.close();
  }
}

export const browserDocumentImagePreprocessor: DocumentImagePreprocessor = {
  id: "browser-canvas-v1",
  preprocess: preprocessDocumentImage
};
