// Template-free table geometry for scanned signature sheets: ink map, ruling-line removal, row bands, columns and an
// explicit expected/detected reconciliation. Pure functions over an 8-bit grayscale raster (0 = black, 255 = white),
// so it is unit-testable without any image library. Browser-safe (no Node imports).

export interface GrayImage { data: Uint8Array; width: number; height: number }
export interface Band { y0: number; y1: number }          // y1 exclusive
export interface ColumnSpan { x0: number; x1: number }    // x1 exclusive

/** Otsu threshold -> 1 = ink. */
export function inkMap(img: GrayImage): Uint8Array {
  const { data, width, height } = img;
  const hist = new Array<number>(256).fill(0);
  for (let i = 0; i < width * height; i += 1) hist[data[i]] += 1;
  const total = width * height;
  let sum = 0;
  for (let t = 0; t < 256; t += 1) sum += t * hist[t];
  let sumB = 0, wB = 0, best = 0, threshold = 128;
  for (let t = 0; t < 256; t += 1) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; threshold = t; }
  }
  const ink = new Uint8Array(total);
  for (let i = 0; i < total; i += 1) ink[i] = data[i] <= threshold ? 1 : 0;
  return ink;
}

/** Clears long horizontal and vertical ruling lines so they cannot merge rows/columns. Returns the cleaned map and line positions. */
export function removeTableLines(ink: Uint8Array, width: number, height: number, minFraction = 0.5): { ink: Uint8Array; horizontal: number[]; vertical: number[] } {
  const out = Uint8Array.from(ink);
  const horizontal: number[] = [], vertical: number[] = [];
  // Horizontal rules, including the soft halo that rotation/JPEG leaves on both sides of a line (up to 3 px, only while still ink-heavy).
  const rowInk = new Array<number>(height).fill(0);
  for (let y = 0; y < height; y += 1) { let n = 0; for (let x = 0; x < width; x += 1) n += ink[y * width + x]; rowInk[y] = n; }
  const isLine = new Array<boolean>(height).fill(false);
  for (let y = 0; y < height; y += 1) if (rowInk[y] >= width * minFraction) isLine[y] = true;
  for (let y = 0; y < height; y += 1) {
    if (!isLine[y] || rowInk[y] < width * minFraction) continue;
    for (const dir of [-1, 1]) for (let k = 1; k <= 3; k += 1) { const yy = y + dir * k; if (yy < 0 || yy >= height || rowInk[yy] < width * 0.18) break; isLine[yy] = true; }
  }
  for (let y = 0; y < height; y += 1) if (isLine[y]) { horizontal.push(y); out.fill(0, y * width, (y + 1) * width); }
  for (let x = 0; x < width; x += 1) {
    let n = 0;
    for (let y = 0; y < height; y += 1) n += ink[y * width + x];
    if (n >= height * minFraction) { vertical.push(x); for (let y = 0; y < height; y += 1) out[y * width + x] = 0; }
  }
  return { ink: out, horizontal, vertical };
}

export function detectRowBands(ink: Uint8Array, width: number, height: number, opts: { minInkFraction?: number; maxGapPx?: number; minHeightPx?: number } = {}): Band[] {
  const minInk = Math.max(2, Math.round(width * (opts.minInkFraction ?? 0.002)));
  const profile = new Array<number>(height).fill(0);
  for (let y = 0; y < height; y += 1) { let n = 0; for (let x = 0; x < width; x += 1) n += ink[y * width + x]; profile[y] = n; }
  const raw: Band[] = [];
  let start = -1;
  for (let y = 0; y <= height; y += 1) {
    const on = y < height && profile[y] >= minInk;
    if (on && start < 0) start = y;
    if (!on && start >= 0) { raw.push({ y0: start, y1: y }); start = -1; }
  }
  if (!raw.length) return [];
  // Merge only gaps that are tiny relative to the typical text height (diacritics, broken strokes), never row-to-row gaps.
  const heights = raw.map((b) => b.y1 - b.y0).sort((a, b) => a - b);
  const typical = heights[Math.floor(heights.length / 2)];
  const maxGap = opts.maxGapPx ?? Math.max(2, Math.round(typical * 0.12));
  const merged: Band[] = [{ ...raw[0] }];
  for (let i = 1; i < raw.length; i += 1) {
    const last = merged[merged.length - 1];
    if (raw[i].y0 - last.y1 <= maxGap) last.y1 = raw[i].y1; else merged.push({ ...raw[i] });
  }
  const minH = opts.minHeightPx ?? Math.max(5, Math.round(typical * 0.3));
  return merged.filter((b) => b.y1 - b.y0 >= minH);
}

/** Columns from the vertical ink profile of the data bands; gaps shorter than minGapPx do not split a column. */
export function detectColumns(ink: Uint8Array, width: number, bands: Band[], opts: { minGapPx?: number; minWidthPx?: number } = {}): ColumnSpan[] {
  if (!bands.length) return [];
  const profile = new Array<number>(width).fill(0);
  for (const b of bands) for (let y = b.y0; y < b.y1; y += 1) for (let x = 0; x < width; x += 1) profile[x] += ink[y * width + x];
  const minGap = opts.minGapPx ?? Math.max(10, Math.round(width * 0.02));
  const minW = opts.minWidthPx ?? Math.max(12, Math.round(width * 0.012)); // specks and JPEG noise never form a column
  const cols: ColumnSpan[] = [];
  let start = -1, lastInk = -1;
  for (let x = 0; x < width; x += 1) {
    if (profile[x] > 0) { if (start < 0) start = x; lastInk = x; }
    else if (start >= 0 && x - lastInk >= minGap) { cols.push({ x0: start, x1: lastInk + 1 }); start = -1; }
  }
  if (start >= 0) cols.push({ x0: start, x1: lastInk + 1 });
  return cols.filter((c) => c.x1 - c.x0 >= minW);
}

export interface RowReconciliation {
  expected: number | null;
  detectedBands: number;
  headerBands: number;
  dataBands: number;
  mergedBandIndexes: number[];   // data-band indexes that look like 2+ rows
  splitBandIndexes: number[];    // data-band indexes that look like fragments of one row
  estimatedRows: number;
  missing: number;
  extra: number;
  consistent: boolean;           // true only when nothing is missing/extra/merged/split
}

export function reconcileRows(bands: Band[], expected: number | null, headerBands?: number): RowReconciliation {
  let header = headerBands ?? 0;
  if (headerBands === undefined && expected != null && bands.length === expected + 1) header = 1;
  const data = bands.slice(header);
  const heights = data.map((b) => b.y1 - b.y0).sort((a, b) => a - b);
  const median = heights.length ? heights[Math.floor(heights.length / 2)] : 0;
  // Row pitch is more robust than height for stacked rows; use pitch between band starts when available.
  const pitches = data.slice(1).map((b, i) => b.y0 - data[i].y0).sort((a, b) => a - b);
  const pitch = pitches.length ? pitches[Math.floor(pitches.length / 2)] : 0;
  const mergedBandIndexes: number[] = [], splitBandIndexes: number[] = [];
  let extraFromMerge = 0, splitPairs = 0;
  data.forEach((b, i) => {
    const h = b.y1 - b.y0;
    if (median && h > median * 1.7) { mergedBandIndexes.push(i); extraFromMerge += Math.max(1, Math.round(h / Math.max(median, pitch * 0.6)) - 1); }
  });
  for (let i = 0; i + 1 < data.length; i += 1) {
    const a = data[i], b = data[i + 1];
    const gap = b.y0 - a.y1;
    if (median && a.y1 - a.y0 < median * 0.55 && b.y1 - b.y0 < median * 0.55 && pitch && b.y0 - a.y0 < pitch * 0.7 && gap >= 0) {
      splitBandIndexes.push(i, i + 1); splitPairs += 1; i += 1;
    }
  }
  const estimatedRows = data.length + extraFromMerge - splitPairs;
  const missing = expected != null ? Math.max(0, expected - estimatedRows) : 0;
  const extra = expected != null ? Math.max(0, estimatedRows - expected) : 0;
  return {
    expected, detectedBands: bands.length, headerBands: header, dataBands: data.length, mergedBandIndexes, splitBandIndexes,
    estimatedRows, missing, extra,
    consistent: !mergedBandIndexes.length && !splitBandIndexes.length && missing === 0 && extra === 0 && (expected != null || data.length > 0)
  };
}

/** Projection-profile skew estimate in degrees (positive = text baseline falls to the right). Searches +-maxDeg. */
export function estimateSkewDegrees(ink: Uint8Array, width: number, height: number, maxDeg = 3, stepDeg = 0.25): number {
  const pts: number[] = [];
  const stride = Math.max(1, Math.floor((width * height) / 60000));
  for (let i = 0, seen = 0; i < ink.length; i += 1) if (ink[i] && (seen++ % stride === 0)) pts.push(i);
  if (pts.length < 50) return 0;
  let best = 0, bestScore = -1, zeroScore = 0;
  for (let a = -maxDeg; a <= maxDeg + 1e-9; a += stepDeg) {
    const t = Math.tan((a * Math.PI) / 180);
    const bins = new Float64Array(height * 2 + 4);
    for (const p of pts) { const y = Math.floor(p / width), x = p - y * width; const yy = Math.round(y - x * t) + height; if (yy >= 0 && yy < bins.length) bins[yy] += 1; }
    let score = 0; for (let i = 0; i < bins.length; i += 1) score += bins[i] * bins[i];
    if (Math.abs(a) < 1e-9) zeroScore = score;
    if (score > bestScore + 1e-9) { bestScore = score; best = a; }
  }
  // Only accept a rotation that clearly sharpens the row profile (guards against flat-topped scripts such as Devanagari).
  return Math.abs(best) < 0.3 || bestScore < zeroScore * 1.04 ? 0 : best;
}
