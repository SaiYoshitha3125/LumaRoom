/// <reference lib="webworker" />

export interface HistogramWorkerRequest {
  id: number;
  rgbaBuffer: ArrayBuffer;
  pixelCount: number;
}

export interface HistogramData {
  r: Uint32Array;
  g: Uint32Array;
  b: Uint32Array;
  luma: Uint32Array;
  maxCount: number;
  shadowClipPercent: number;
  highlightClipPercent: number;
  shadowClipped: boolean;
  highlightClipped: boolean;
}

export interface HistogramWorkerResponse {
  id: number;
  data: HistogramData;
}

export function computeHistogramBins(
  rgba: Uint8Array,
  pixelCount: number
): HistogramData {
  const r = new Uint32Array(256);
  const g = new Uint32Array(256);
  const b = new Uint32Array(256);
  const luma = new Uint32Array(256);

  let shadowClip = 0;
  let highlightClip = 0;

  for (let i = 0; i < pixelCount; i += 1) {
    const off = i * 4;
    const rv = rgba[off];
    const gv = rgba[off + 1];
    const bv = rgba[off + 2];

    r[rv] += 1;
    g[gv] += 1;
    b[bv] += 1;

    // Rec.709 integer luminance approximation: 0.2126 R + 0.7152 G + 0.0722 B
    const lv = Math.min(255, Math.round(0.2126 * rv + 0.7152 * gv + 0.0722 * bv));
    luma[lv] += 1;

    if (rv === 0 && gv === 0 && bv === 0) {
      shadowClip += 1;
    }
    if (rv === 255 || gv === 255 || bv === 255) {
      highlightClip += 1;
    }
  }

  // Scale vertical axis using bins [2..253] so pure-black or pure-white spikes
  // don't crush the visible midtone distribution down to 1 pixel tall.
  let maxCount = 1;
  for (let i = 2; i <= 253; i += 1) {
    if (r[i] > maxCount) maxCount = r[i];
    if (g[i] > maxCount) maxCount = g[i];
    if (b[i] > maxCount) maxCount = b[i];
    if (luma[i] > maxCount) maxCount = luma[i];
  }
  if (maxCount === 1) {
    // Fallback for solid black/white test images
    for (let i = 0; i < 256; i += 1) {
      if (luma[i] > maxCount) maxCount = luma[i];
    }
  }

  const total = Math.max(1, pixelCount);
  const shadowClipPercent = (shadowClip / total) * 100;
  const highlightClipPercent = (highlightClip / total) * 100;

  return {
    r,
    g,
    b,
    luma,
    maxCount,
    shadowClipPercent,
    highlightClipPercent,
    shadowClipped: shadowClipPercent > 0.1,
    highlightClipped: highlightClipPercent > 0.1,
  };
}

self.onmessage = (event: MessageEvent<HistogramWorkerRequest>) => {
  const { id, rgbaBuffer, pixelCount } = event.data;
  const rgba = new Uint8Array(rgbaBuffer);
  const data = computeHistogramBins(rgba, pixelCount);

  const response: HistogramWorkerResponse = { id, data };
  self.postMessage(response, [
    data.r.buffer,
    data.g.buffer,
    data.b.buffer,
    data.luma.buffer,
  ]);
};
