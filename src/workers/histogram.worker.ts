/// <reference lib="webworker" />

export const VECTORSCOPE_SIZE = 64;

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
  /** 64x64 Cb/Cr chroma scatter density for Skin-Tone Vectorscope */
  vectorscope?: Uint16Array;
  vectorscopeMax?: number;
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
  const vectorscope = new Uint16Array(VECTORSCOPE_SIZE * VECTORSCOPE_SIZE);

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

    // Rec.709 Cb / Cr normalized into [-0.5, +0.5] for Vectorscope scatter plot
    const rn = rv / 255;
    const gn = gv / 255;
    const bn = bv / 255;
    const cb = -0.1146 * rn - 0.3854 * gn + 0.5 * bn;
    const cr = 0.5 * rn - 0.4542 * gn - 0.0458 * bn;
    const vx = Math.max(
      0,
      Math.min(VECTORSCOPE_SIZE - 1, Math.round((cb + 0.5) * (VECTORSCOPE_SIZE - 1)))
    );
    const vy = Math.max(
      0,
      Math.min(VECTORSCOPE_SIZE - 1, Math.round((0.5 - cr) * (VECTORSCOPE_SIZE - 1)))
    );
    const vIdx = vy * VECTORSCOPE_SIZE + vx;
    if (vectorscope[vIdx] < 65535) {
      vectorscope[vIdx] += 1;
    }

    if (rv === 0 && gv === 0 && bv === 0) {
      shadowClip += 1;
    }
    if (rv === 255 || gv === 255 || bv === 255) {
      highlightClip += 1;
    }
  }

  let maxCount = 1;
  for (let i = 2; i <= 253; i += 1) {
    if (r[i] > maxCount) maxCount = r[i];
    if (g[i] > maxCount) maxCount = g[i];
    if (b[i] > maxCount) maxCount = b[i];
    if (luma[i] > maxCount) maxCount = luma[i];
  }
  if (maxCount === 1) {
    for (let i = 0; i < 256; i += 1) {
      if (luma[i] > maxCount) maxCount = luma[i];
    }
  }

  let vectorscopeMax = 1;
  for (let i = 0; i < vectorscope.length; i += 1) {
    if (vectorscope[i] > vectorscopeMax) vectorscopeMax = vectorscope[i];
  }

  const total = Math.max(1, pixelCount);
  const shadowClipPercent = (shadowClip / total) * 100;
  const highlightClipPercent = (highlightClip / total) * 100;

  return {
    r,
    g,
    b,
    luma,
    vectorscope,
    vectorscopeMax,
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
  const transfers: Transferable[] = [
    data.r.buffer,
    data.g.buffer,
    data.b.buffer,
    data.luma.buffer,
  ];
  if (data.vectorscope) {
    transfers.push(data.vectorscope.buffer);
  }
  self.postMessage(response, transfers);
};
