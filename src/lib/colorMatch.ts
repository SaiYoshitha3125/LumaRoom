import type { ColorMatchSettings } from '@/types/models';

export interface LabStats {
  meanL: number;
  meanA: number;
  meanB: number;
  stdL: number;
  stdA: number;
  stdB: number;
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Converts sRGB [0..1] to CIE L*a*b* (D65) matching our GPU shader formula. */
export function srgbToLab(r: number, g: number, b: number): [number, number, number] {
  const rl = srgbToLinear(r);
  const gl = srgbToLinear(g);
  const bl = srgbToLinear(b);

  const x = (0.4124564 * rl + 0.3575761 * gl + 0.1804375 * bl) / 0.95047;
  const y = 0.2126729 * rl + 0.7151522 * gl + 0.072175 * bl;
  const z = (0.0193339 * rl + 0.119192 * gl + 0.9503041 * bl) / 1.08883;

  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);

  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/**
 * Computes mean & standard deviation in CIE L*a*b* space for Reinhard Color Transfer.
 * Pixels with alpha < 128 are ignored.
 */
export function extractLabStatsFromRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  pixelCount: number
): LabStats {
  let sumL = 0;
  let sumA = 0;
  let sumB = 0;
  let sumL2 = 0;
  let sumA2 = 0;
  let sumB2 = 0;
  let count = 0;

  for (let i = 0; i < pixelCount; i += 1) {
    const off = i * 4;
    if (rgba[off + 3] < 128) continue;
    const [L, A, B] = srgbToLab(
      rgba[off] / 255,
      rgba[off + 1] / 255,
      rgba[off + 2] / 255
    );
    sumL += L;
    sumA += A;
    sumB += B;
    sumL2 += L * L;
    sumA2 += A * A;
    sumB2 += B * B;
    count += 1;
  }

  if (count === 0) {
    return { meanL: 50, meanA: 0, meanB: 0, stdL: 20, stdA: 10, stdB: 10 };
  }

  const meanL = sumL / count;
  const meanA = sumA / count;
  const meanB = sumB / count;

  const stdL = Math.max(2.0, Math.sqrt(Math.max(0, sumL2 / count - meanL * meanL)));
  const stdA = Math.max(1.5, Math.sqrt(Math.max(0, sumA2 / count - meanA * meanA)));
  const stdB = Math.max(1.5, Math.sqrt(Math.max(0, sumB2 / count - meanB * meanB)));

  return { meanL, meanA, meanB, stdL, stdA, stdB };
}

/**
 * Decodes any user-picked reference photo on-device and extracts its Lab colour signature
 * so LumaRoom can transfer its colour atmosphere onto the active photo at 60fps.
 */
export async function extractColorMatchFromBlob(
  blob: Blob,
  referenceName: string
): Promise<ColorMatchSettings> {
  const bitmap = await createImageBitmap(blob);
  try {
    const maxEdge = 160;
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(8, Math.round(bitmap.width * scale));
    const h = Math.max(8, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Unable to acquire 2D canvas context for Color Match');
    ctx.drawImage(bitmap, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    const stats = extractLabStatsFromRgba(data, w * h);

    return {
      referenceName,
      ...stats,
      intensity: 70,
    };
  } finally {
    bitmap.close();
  }
}
