import { createDefaultEditSettings, type EditSettings } from '@/types/models';

const RECIPE_PREFIX = 'LR1:';

/**
 * Computes a compact delta containing only non-default edit fields so recipes stay tiny
 * enough to fit comfortably inside a scannable QR code.
 * Excludes bulky raw LUT arrays & brush strokes when generating a shareable recipe.
 */
export function encodeEditRecipe(settings: EditSettings): string {
  const defaults = createDefaultEditSettings();
  const delta: Record<string, unknown> = {};

  const scalarKeys: Array<keyof EditSettings> = [
    'temperature',
    'tint',
    'exposure',
    'contrast',
    'highlights',
    'shadows',
    'whites',
    'blacks',
    'texture',
    'clarity',
    'dehaze',
    'vibrance',
    'saturation',
    'toneCurveMode',
  ];

  for (const key of scalarKeys) {
    if (settings[key] !== defaults[key]) {
      delta[key] = settings[key];
    }
  }

  const flatObjectKeys: Array<
    'parametricCurve' | 'detail' | 'effects' | 'calibration'
  > = ['parametricCurve', 'detail', 'effects', 'calibration'];

  for (const key of flatObjectKeys) {
    const cur = settings[key] as Record<string, unknown>;
    const def = defaults[key] as Record<string, unknown>;
    const sub: Record<string, unknown> = {};
    let changed = false;
    for (const [k, v] of Object.entries(cur)) {
      if (v !== def[k]) {
        sub[k] = v;
        changed = true;
      }
    }
    if (changed) delta[key] = sub;
  }

  const deepKeys: Array<'pointCurves' | 'hsl' | 'colorGrading' | 'colorMatch'> = [
    'pointCurves',
    'hsl',
    'colorGrading',
    'colorMatch',
  ];

  for (const key of deepKeys) {
    if (JSON.stringify(settings[key]) !== JSON.stringify(defaults[key])) {
      delta[key] = settings[key];
    }
  }

  const json = JSON.stringify(delta);
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  const b64 = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  return `${RECIPE_PREFIX}${b64}`;
}

export function decodeEditRecipe(code: string): Partial<EditSettings> {
  const trimmed = code.trim();
  if (trimmed.startsWith('{')) {
    return JSON.parse(trimmed) as Partial<EditSettings>;
  }
  if (!trimmed.startsWith(RECIPE_PREFIX)) {
    throw new Error('Invalid recipe code. Expected a code starting with "LR1:".');
  }
  const b64url = trimmed.slice(RECIPE_PREFIX.length);
  const pad = b64url.length % 4 === 0 ? '' : '='.repeat(4 - (b64url.length % 4));
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/') + pad;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  const json = new TextDecoder().decode(bytes);
  const parsed = JSON.parse(json) as Partial<EditSettings>;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Recipe payload is not a valid settings object.');
  }
  return parsed;
}

// ============================================================================
// Pure-TypeScript ISO/IEC 18004 QR Code Matrix Generator (Byte Mode, ECC Level L)
// Supports Versions 1 through 10 (up to 271 bytes) with zero external packages.
// ============================================================================

interface QrVersionSpec {
  version: number;
  size: number;
  dataCodewords: number;
  ecPerBlock: number;
  blocks: number;
  alignments: number[];
}

// Single/equal-block ECC Level L tables for Versions 1..10 (ISO/IEC 18004 Table 9)
const QR_SPECS: QrVersionSpec[] = [
  { version: 1, size: 21, dataCodewords: 19, ecPerBlock: 7, blocks: 1, alignments: [] },
  { version: 2, size: 25, dataCodewords: 34, ecPerBlock: 10, blocks: 1, alignments: [6, 18] },
  { version: 3, size: 29, dataCodewords: 55, ecPerBlock: 15, blocks: 1, alignments: [6, 22] },
  { version: 4, size: 33, dataCodewords: 80, ecPerBlock: 20, blocks: 1, alignments: [6, 26] },
  { version: 5, size: 37, dataCodewords: 108, ecPerBlock: 26, blocks: 1, alignments: [6, 30] },
  { version: 6, size: 41, dataCodewords: 136, ecPerBlock: 18, blocks: 2, alignments: [6, 34] },
  { version: 7, size: 45, dataCodewords: 156, ecPerBlock: 20, blocks: 2, alignments: [6, 22, 38] },
  { version: 8, size: 49, dataCodewords: 194, ecPerBlock: 24, blocks: 2, alignments: [6, 24, 42] },
  { version: 9, size: 53, dataCodewords: 232, ecPerBlock: 30, blocks: 2, alignments: [6, 26, 46] },
  { version: 10, size: 57, dataCodewords: 274, ecPerBlock: 18, blocks: 4, alignments: [6, 28, 50] },
  { version: 11, size: 61, dataCodewords: 324, ecPerBlock: 20, blocks: 4, alignments: [6, 30, 54] },
  { version: 12, size: 65, dataCodewords: 370, ecPerBlock: 24, blocks: 4, alignments: [6, 32, 58] },
  { version: 13, size: 69, dataCodewords: 428, ecPerBlock: 26, blocks: 4, alignments: [6, 34, 62] },
  { version: 14, size: 73, dataCodewords: 461, ecPerBlock: 30, blocks: 4, alignments: [6, 26, 46, 66] },
];

// GF(256) exp/log tables with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11D)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) GF_EXP[i] = GF_EXP[i - 255];
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEcc(data: Uint8Array, ecLen: number): Uint8Array {
  const gen = rsGeneratorPoly(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i += 1) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j += 1) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

// Precomputed 15-bit format strings for ECC Level L (01) and Mask 0..7 (with 0x5412 XOR mask)
const FORMAT_L_MASKS = [
  0x77c4, 0x72f3, 0x7daa, 0x789d, 0x662f, 0x6318, 0x6c41, 0x6976,
];

// 18-bit version info for Versions 7..14 (ISO/IEC 18004 Annex D)
const VERSION_INFO: Record<number, number> = {
  7: 0x07c94,
  8: 0x085bc,
  9: 0x09a99,
  10: 0x0a4d3,
  11: 0x0bbf6,
  12: 0x0c762,
  13: 0x0d847,
  14: 0x0e60d,
};

export interface QrMatrix {
  size: number;
  version: number;
  modules: Uint8Array; // 1 = dark, 0 = light (row-major size*size)
}

/**
 * Generates a scannable ISO/IEC 18004 QR Code matrix for any UTF-8 text up to 270 bytes.
 * Returns null if payload exceeds Version 10 capacity.
 */
export function generateQrMatrix(text: string): QrMatrix | null {
  const payload = new TextEncoder().encode(text);
  const spec = QR_SPECS.find((s) => {
    const countBits = s.version <= 9 ? 8 : 16;
    const capacityBytes = Math.floor((s.dataCodewords * 8 - 4 - countBits) / 8);
    return payload.length <= capacityBytes;
  });
  if (!spec) return null;

  // 1. Build bit stream: Byte Mode (0100) + length + payload + terminator + pad bytes
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i -= 1) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(payload.length, spec.version <= 9 ? 8 : 16);
  for (let i = 0; i < payload.length; i += 1) pushBits(payload[i], 8);

  const totalBits = spec.dataCodewords * 8;
  const termLen = Math.min(4, totalBits - bits.length);
  pushBits(0, termLen);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataBytes = new Uint8Array(spec.dataCodewords);
  for (let i = 0; i < bits.length / 8; i += 1) {
    let b = 0;
    for (let k = 0; k < 8; k += 1) b = (b << 1) | bits[i * 8 + k];
    dataBytes[i] = b;
  }
  const padBytes = [0xec, 0x11];
  for (let i = bits.length / 8, p = 0; i < spec.dataCodewords; i += 1, p ^= 1) {
    dataBytes[i] = padBytes[p];
  }

  // 2. Split into RS blocks & interleave
  const shortBlockLen = Math.floor(spec.dataCodewords / spec.blocks);
  const longBlocks = spec.dataCodewords % spec.blocks;
  const shortBlocks = spec.blocks - longBlocks;

  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let b = 0; b < spec.blocks; b += 1) {
    const len = b < shortBlocks ? shortBlockLen : shortBlockLen + 1;
    const chunk = dataBytes.subarray(offset, offset + len);
    offset += len;
    dataBlocks.push(chunk);
    ecBlocks.push(rsComputeEcc(chunk, spec.ecPerBlock));
  }

  const finalCodewords: number[] = [];
  const maxDataLen = shortBlockLen + (longBlocks > 0 ? 1 : 0);
  for (let i = 0; i < maxDataLen; i += 1) {
    for (const blk of dataBlocks) {
      if (i < blk.length) finalCodewords.push(blk[i]);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i += 1) {
    for (const ec of ecBlocks) finalCodewords.push(ec[i]);
  }

  // 3. Place function patterns into matrix
  const size = spec.size;
  const modules = new Uint8Array(size * size);
  const isFunction = new Uint8Array(size * size);

  const setFn = (x: number, y: number, dark: boolean) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    modules[y * size + x] = dark ? 1 : 0;
    isFunction[y * size + x] = 1;
  };

  const drawFinder = (cx: number, cy: number) => {
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        setFn(cx + dx, cy + dy, d !== 2 && d !== 4);
      }
    }
  };
  drawFinder(3, 3);
  drawFinder(size - 4, 3);
  drawFinder(3, size - 4);

  // Timing patterns
  for (let i = 8; i < size - 8; i += 1) {
    setFn(i, 6, i % 2 === 0);
    setFn(6, i, i % 2 === 0);
  }

  // Alignment patterns
  for (const ay of spec.alignments) {
    for (const ax of spec.alignments) {
      if (isFunction[ay * size + ax]) continue;
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          setFn(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }

  // Dark module & reserve format/version areas
  setFn(8, size - 8, true);
  for (let i = 0; i < 9; i += 1) {
    if (!isFunction[8 * size + i]) setFn(i, 8, false);
    if (!isFunction[i * size + 8]) setFn(8, i, false);
  }
  for (let i = 0; i < 8; i += 1) {
    setFn(size - 1 - i, 8, false);
    if (i < 7) setFn(8, size - 1 - i, false);
  }

  const vInfo = VERSION_INFO[spec.version];
  if (vInfo !== undefined) {
    for (let i = 0; i < 18; i += 1) {
      const bit = ((vInfo >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFn(a, b, bit);
      setFn(b, a, bit);
    }
  }

  // 4. Zigzag bit placement + Mask 0 ((x + y) % 2 === 0)
  const maskIdx = 0;
  let bitIndex = 0;
  const totalDataBits = finalCodewords.length * 8;
  let upward = true;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert += 1) {
      const y = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j += 1) {
        const x = right - j;
        if (isFunction[y * size + x]) continue;
        let dark = false;
        if (bitIndex < totalDataBits) {
          const cw = finalCodewords[bitIndex >>> 3];
          dark = ((cw >>> (7 - (bitIndex & 7))) & 1) === 1;
          bitIndex += 1;
        }
        const invert = (x + y) % 2 === 0;
        modules[y * size + x] = dark !== invert ? 1 : 0;
      }
    }
    upward = !upward;
  }

  // 5. Write 15-bit format info for ECC L + Mask 0
  const fmt = FORMAT_L_MASKS[maskIdx];
  const fBit = (i: number) => ((fmt >>> i) & 1) === 1;
  for (let i = 0; i <= 5; i += 1) setFn(8, i, fBit(i));
  setFn(8, 7, fBit(6));
  setFn(8, 8, fBit(7));
  setFn(7, 8, fBit(8));
  for (let i = 9; i < 15; i += 1) setFn(14 - i, 8, fBit(i));
  for (let i = 0; i < 8; i += 1) setFn(size - 1 - i, 8, fBit(i));
  for (let i = 8; i < 15; i += 1) setFn(8, size - 15 + i, fBit(i));

  return { size, version: spec.version, modules };
}
