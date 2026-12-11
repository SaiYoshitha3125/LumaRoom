import type { CubeLutSettings } from '@/types/models';

export interface BuiltInLutDescriptor {
  id: string;
  name: string;
  description: string;
  build: () => CubeLutSettings;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Parses a standard Adobe / DaVinci Resolve `.cube` 3D LUT file.
 * Supports TITLE, LUT_3D_SIZE, DOMAIN_MIN, DOMAIN_MAX, and comments (#).
 * Values are normalized into [0, 1] in standard B-major / G-mid / R-fast order.
 */
export function parseCubeLut(
  text: string,
  fallbackName = 'Custom LUT'
): CubeLutSettings {
  const lines = text.split(/\r?\n/);
  let title = fallbackName.replace(/\.cube$/i, '');
  let size = 0;
  let domainMin: [number, number, number] = [0, 0, 0];
  let domainMax: [number, number, number] = [1, 1, 1];
  const rawValues: number[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    if (line.toUpperCase().startsWith('TITLE')) {
      const m = line.match(/TITLE\s+"?([^"]+)"?/i);
      if (m?.[1]) title = m[1].trim();
      continue;
    }
    if (line.toUpperCase().startsWith('LUT_3D_SIZE')) {
      const parts = line.split(/\s+/);
      const parsed = Number(parts[1]);
      if (Number.isInteger(parsed) && parsed >= 2 && parsed <= 65) {
        size = parsed;
      }
      continue;
    }
    if (line.toUpperCase().startsWith('DOMAIN_MIN')) {
      const p = line.split(/\s+/).slice(1).map(Number);
      if (p.length >= 3 && p.every(Number.isFinite)) {
        domainMin = [p[0], p[1], p[2]];
      }
      continue;
    }
    if (line.toUpperCase().startsWith('DOMAIN_MAX')) {
      const p = line.split(/\s+/).slice(1).map(Number);
      if (p.length >= 3 && p.every(Number.isFinite)) {
        domainMax = [p[0], p[1], p[2]];
      }
      continue;
    }
    if (/^[A-Z_]/i.test(line)) {
      // Ignore unsupported keywords like LUT_1D_SIZE or LUT_3D_INPUT_RANGE
      continue;
    }

    const nums = line.split(/\s+/).map(Number);
    if (nums.length >= 3 && nums.slice(0, 3).every(Number.isFinite)) {
      rawValues.push(nums[0], nums[1], nums[2]);
    }
  }

  if (size < 2) {
    // Infer cube root if LUT_3D_SIZE header was omitted
    const count = Math.round(Math.cbrt(rawValues.length / 3));
    if (count * count * count * 3 === rawValues.length && count >= 2) {
      size = count;
    } else {
      throw new Error('Invalid .cube file: missing LUT_3D_SIZE header.');
    }
  }

  const expected = size * size * size * 3;
  if (rawValues.length < expected) {
    throw new Error(
      `Incomplete .cube LUT: expected ${size}^3 (${size * size * size}) triplets, found ${Math.floor(rawValues.length / 3)}.`
    );
  }

  const invRange: [number, number, number] = [
    1 / Math.max(1e-5, domainMax[0] - domainMin[0]),
    1 / Math.max(1e-5, domainMax[1] - domainMin[1]),
    1 / Math.max(1e-5, domainMax[2] - domainMin[2]),
  ];

  // Downsample oversized 65^3 LUTs to 33^3 so JSON sidecars & IndexedDB stay compact
  if (size > 33) {
    const target = 33;
    const compact: number[] = new Array(target * target * target * 3);
    let out = 0;
    for (let bi = 0; bi < target; bi += 1) {
      const sb = Math.round((bi / (target - 1)) * (size - 1));
      for (let gi = 0; gi < target; gi += 1) {
        const sg = Math.round((gi / (target - 1)) * (size - 1));
        for (let ri = 0; ri < target; ri += 1) {
          const sr = Math.round((ri / (target - 1)) * (size - 1));
          const srcIdx = ((sb * size + sg) * size + sr) * 3;
          compact[out++] = clamp01((rawValues[srcIdx] - domainMin[0]) * invRange[0]);
          compact[out++] = clamp01((rawValues[srcIdx + 1] - domainMin[1]) * invRange[1]);
          compact[out++] = clamp01((rawValues[srcIdx + 2] - domainMin[2]) * invRange[2]);
        }
      }
    }
    return { name: title, size: target, data: compact, intensity: 100 };
  }

  const data = new Array<number>(expected);
  for (let i = 0; i < expected; i += 3) {
    data[i] = clamp01((rawValues[i] - domainMin[0]) * invRange[0]);
    data[i + 1] = clamp01((rawValues[i + 1] - domainMin[1]) * invRange[1]);
    data[i + 2] = clamp01((rawValues[i + 2] - domainMin[2]) * invRange[2]);
  }

  return { name: title, size, data, intensity: 100 };
}

/**
 * Packs a 3D LUT (size^3 RGB floats in B-major, G-mid, R-fast order) into a
 * horizontal 2D strip of dimensions (size * size) x size RGBA8 for WebGL2 sampling.
 * Texel (x = b * size + r, y = g) stores RGB for lattice coordinate (r, g, b).
 */
export function packCubeLutToRgba8(
  size: number,
  data: number[]
): { width: number; height: number; pixels: Uint8Array } {
  const width = size * size;
  const height = size;
  const pixels = new Uint8Array(width * height * 4);

  for (let b = 0; b < size; b += 1) {
    for (let g = 0; g < size; g += 1) {
      for (let r = 0; r < size; r += 1) {
        const srcIdx = ((b * size + g) * size + r) * 3;
        const x = b * size + r;
        const y = g;
        const dstIdx = (y * width + x) * 4;
        pixels[dstIdx] = Math.round(clamp01(data[srcIdx] ?? r / (size - 1)) * 255);
        pixels[dstIdx + 1] = Math.round(clamp01(data[srcIdx + 1] ?? g / (size - 1)) * 255);
        pixels[dstIdx + 2] = Math.round(clamp01(data[srcIdx + 2] ?? b / (size - 1)) * 255);
        pixels[dstIdx + 3] = 255;
      }
    }
  }
  return { width, height, pixels };
}

function buildProceduralLut(
  name: string,
  transform: (r: number, g: number, b: number) => [number, number, number],
  size = 17
): CubeLutSettings {
  const data = new Array<number>(size * size * size * 3);
  let p = 0;
  for (let b = 0; b < size; b += 1) {
    const bv = b / (size - 1);
    for (let g = 0; g < size; g += 1) {
      const gv = g / (size - 1);
      for (let r = 0; r < size; r += 1) {
        const rv = r / (size - 1);
        const [or, og, ob] = transform(rv, gv, bv);
        data[p++] = Number(clamp01(or).toFixed(4));
        data[p++] = Number(clamp01(og).toFixed(4));
        data[p++] = Number(clamp01(ob).toFixed(4));
      }
    }
  }
  return { name, size, data, intensity: 85 };
}

function sCurve(x: number, strength: number): number {
  const s = x * x * (3 - 2 * x);
  return x + (s - x) * strength;
}

export const BUILT_IN_LUTS: BuiltInLutDescriptor[] = [
  {
    id: 'kodak-2383',
    name: 'Kodak 2383 Print',
    description: 'Classic cinema print: deep cyan shadows, rich golden highlights',
    build: () =>
      buildProceduralLut('Kodak 2383 Print', (r, g, b) => {
        const cr = sCurve(r, 0.42);
        const cg = sCurve(g, 0.36);
        const cb = sCurve(b, 0.44);
        const lum = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
        const sh = 1 - Math.min(1, lum * 2.1);
        const hi = Math.max(0, (lum - 0.45) * 1.8);
        return [
          cr * 1.03 - sh * 0.045 + hi * 0.045,
          cg * 0.99 + sh * 0.015 + hi * 0.012,
          cb * 0.95 + sh * 0.055 - hi * 0.04,
        ];
      }),
  },
  {
    id: 'fuji-eterna',
    name: 'Fuji Eterna 250D',
    description: 'Soft cinema roll-off with emerald shadows and pastel skin tones',
    build: () =>
      buildProceduralLut('Fuji Eterna 250D', (r, g, b) => {
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        // Soft toe lift + gentle desaturation
        const dr = lum + (r - lum) * 0.88;
        const dg = lum + (g - lum) * 0.92;
        const db = lum + (b - lum) * 0.86;
        const sh = 1 - Math.min(1, lum * 2.0);
        return [
          0.02 + dr * 0.94 - sh * 0.02,
          0.025 + dg * 0.95 + sh * 0.03,
          0.028 + db * 0.93 + sh * 0.018,
        ];
      }),
  },
  {
    id: 'bleach-bypass',
    name: 'Cinema Bleach Bypass',
    description: 'High-contrast metallic silver-retention thriller look',
    build: () =>
      buildProceduralLut('Cinema Bleach Bypass', (r, g, b) => {
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const cLum = sCurve(lum, 0.72);
        const desatR = cLum + (r - lum) * 0.42;
        const desatG = cLum + (g - lum) * 0.44;
        const desatB = cLum + (b - lum) * 0.48;
        return [desatR * 0.98, desatG * 1.0, desatB * 1.04];
      }),
  },
];
