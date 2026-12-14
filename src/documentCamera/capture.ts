import type { DocumentCorners } from "../documentIntelligence/quality.ts";

const clamp = (value: number, minimum: number, maximum: number) =>
  Math.min(maximum, Math.max(minimum, value));

function distance(left: { x: number; y: number }, right: { x: number; y: number }): number {
  return Math.hypot(right.x - left.x, right.y - left.y);
}

function reduceShadows(imageData: ImageData): void {
  const tileSize = 48;
  const { width, height, data } = imageData;
  for (let tileY = 0; tileY < height; tileY += tileSize) {
    for (let tileX = 0; tileX < width; tileX += tileSize) {
      const right = Math.min(width, tileX + tileSize);
      const bottom = Math.min(height, tileY + tileSize);
      let luminanceTotal = 0;
      let pixels = 0;
      for (let y = tileY; y < bottom; y += 1) {
        for (let x = tileX; x < right; x += 1) {
          const offset = (y * width + x) * 4;
          luminanceTotal += data[offset] * 0.299 + data[offset + 1] * 0.587 + data[offset + 2] * 0.114;
          pixels += 1;
        }
      }
      const mean = pixels ? luminanceTotal / pixels : 180;
      const gain = clamp(178 / Math.max(60, mean), 0.82, 1.28);
      for (let y = tileY; y < bottom; y += 1) {
        for (let x = tileX; x < right; x += 1) {
          const offset = (y * width + x) * 4;
          for (let channel = 0; channel < 3; channel += 1) {
            data[offset + channel] = clamp((data[offset + channel] - 128) * 1.08 + 128, 0, 255) * gain;
          }
        }
      }
    }
  }
}

export function perspectiveCorrectImageData(
  source: ImageData,
  corners: DocumentCorners,
  maximumDimension = 2400
): ImageData {
  if (!Number.isInteger(maximumDimension) || maximumDimension < 2 || maximumDimension > 2400) {
    throw new Error("Invalid document capture resolution.");
  }
  if (source.width < 2 || source.height < 2 || source.data.length !== source.width * source.height * 4) {
    throw new Error("Invalid document source image.");
  }
  const polygon = [corners.topLeft, corners.topRight, corners.bottomRight, corners.bottomLeft];
  if (polygon.some(point => !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
    point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1)) {
    throw new Error("Invalid document corners.");
  }
  // Require a convex, clockwise quadrilateral in image coordinates.
  for (let i = 0; i < polygon.length; i += 1) {
    const a = polygon[i], b = polygon[(i + 1) % 4], c = polygon[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (cross <= 1e-8) throw new Error("Invalid document corners.");
  }
  const points = {
    topLeft: { x: corners.topLeft.x * source.width, y: corners.topLeft.y * source.height },
    topRight: { x: corners.topRight.x * source.width, y: corners.topRight.y * source.height },
    bottomRight: { x: corners.bottomRight.x * source.width, y: corners.bottomRight.y * source.height },
    bottomLeft: { x: corners.bottomLeft.x * source.width, y: corners.bottomLeft.y * source.height }
  };
  const estimatedWidth = Math.max(
    distance(points.topLeft, points.topRight),
    distance(points.bottomLeft, points.bottomRight)
  );
  const estimatedHeight = Math.max(
    distance(points.topLeft, points.bottomLeft),
    distance(points.topRight, points.bottomRight)
  );
  const scale = Math.min(1, maximumDimension / Math.max(estimatedWidth, estimatedHeight));
  const width = Math.max(2, Math.round(estimatedWidth * scale));
  const height = Math.max(2, Math.round(estimatedHeight * scale));
  const output = new ImageData(width, height);
  for (let y = 0; y < height; y += 1) {
    const vertical = height === 1 ? 0 : y / (height - 1);
    for (let x = 0; x < width; x += 1) {
      const horizontal = width === 1 ? 0 : x / (width - 1);
      const topX = points.topLeft.x + (points.topRight.x - points.topLeft.x) * horizontal;
      const topY = points.topLeft.y + (points.topRight.y - points.topLeft.y) * horizontal;
      const bottomX = points.bottomLeft.x + (points.bottomRight.x - points.bottomLeft.x) * horizontal;
      const bottomY = points.bottomLeft.y + (points.bottomRight.y - points.bottomLeft.y) * horizontal;
      // Interpolate neighbouring pixels instead of rounding away thin ink strokes.
      const sourceX = clamp(topX + (bottomX - topX) * vertical, 0, source.width - 1);
      const sourceY = clamp(topY + (bottomY - topY) * vertical, 0, source.height - 1);
      const x0 = Math.floor(sourceX);
      const y0 = Math.floor(sourceY);
      const x1 = Math.min(x0 + 1, source.width - 1);
      const y1 = Math.min(y0 + 1, source.height - 1);
      const fx = sourceX - x0;
      const fy = sourceY - y0;
      const a = (y0 * source.width + x0) * 4;
      const b = (y0 * source.width + x1) * 4;
      const c = (y1 * source.width + x0) * 4;
      const d = (y1 * source.width + x1) * 4;
      const outputOffset = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        const top = source.data[a + channel] * (1 - fx) + source.data[b + channel] * fx;
        const bottom = source.data[c + channel] * (1 - fx) + source.data[d + channel] * fx;
        output.data[outputOffset + channel] = top * (1 - fy) + bottom * fy;
      }
      output.data[outputOffset + 3] = 255;
    }
  }
  reduceShadows(output);
  return output;
}

export async function captureCorrectedDocumentFrame(
  video: HTMLVideoElement,
  corners: DocumentCorners
): Promise<File> {
  const sourceCanvas = document.createElement("canvas");
  sourceCanvas.width = video.videoWidth;
  sourceCanvas.height = video.videoHeight;
  const sourceContext = sourceCanvas.getContext("2d", { willReadFrequently: true });
  if (!sourceContext) throw new Error("Camera capture canvas is unavailable.");
  sourceContext.drawImage(video, 0, 0, sourceCanvas.width, sourceCanvas.height);
  const corrected = perspectiveCorrectImageData(
    sourceContext.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height),
    corners
  );
  const outputCanvas = document.createElement("canvas");
  outputCanvas.width = corrected.width;
  outputCanvas.height = corrected.height;
  const outputContext = outputCanvas.getContext("2d");
  if (!outputContext) throw new Error("Corrected document canvas is unavailable.");
  outputContext.putImageData(corrected, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => outputCanvas.toBlob(resolve, "image/jpeg", 0.92));
  if (!blob || blob.size === 0 || blob.type !== "image/jpeg") throw new Error("Unable to encode the corrected document image.");
  return new File([blob], `voiceup-document-${Date.now()}.jpg`, {
    type: "image/jpeg",
    lastModified: Date.now()
  });
}
