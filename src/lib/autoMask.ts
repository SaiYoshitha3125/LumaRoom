/**
 * On-device automatic masks: Subject, Sky, Background, People and (estimated) Depth Range.
 *
 * IMPORTANT - what this is and is not:
 *   These are classical computer-vision heuristics (colour statistics, saliency, connected
 *   components, simple priors). They are NOT a neural network. They work well on typical
 *   photographs (clear skies, a salient subject on a calmer background, visible skin) and
 *   will be wrong on hard cases. Nothing is uploaded: everything runs locally on a small
 *   "analysis" copy of the photo (<= 256 px on the long edge), takes a few milliseconds, and
 *   is cached. The GPU then up-samples the low-resolution result and snaps its edges to the
 *   real image edges with a colour-guided (joint bilateral) filter - see
 *   MASK_COMPONENT_FRAGMENT_SHADER (compType 5).
 *
 * Conventions:
 *   - Analysis images and the intermediate float planes are stored TOP-DOWN (row 0 = top).
 *   - `computeAutoMaskBytesGl` returns bytes in OpenGL row order (row 0 = bottom) so it can be
 *     uploaded with texImage2D directly, exactly like the brush raster.
 *   - A mask value is coverage in [0, 1] (1 = fully selected).
 */
import type { MaskShapeType } from '@/types/models';

export interface AnalysisImage {
  width: number;
  height: number;
  /** sRGB, 8 bits per channel, RGBA, rows top-down. */
  rgba: Uint8ClampedArray;
}

export type AutoMaskKind = 'subject' | 'sky' | 'background' | 'people' | 'depth';

export const ANALYSIS_MAX_EDGE = 256;

// ---------------------------------------------------------------------------
// Analysis image creation
// ---------------------------------------------------------------------------

/** Down-scales a decoded bitmap to a small RGBA grid the detectors can chew through quickly. */
export function createAnalysisImage(
  source: ImageBitmap,
  maxEdge = ANALYSIS_MAX_EDGE
): AnalysisImage | null {
  const scale = Math.min(1, maxEdge / Math.max(source.width, source.height));
  const width = Math.max(8, Math.round(source.width * scale));
  const height = Math.max(8, Math.round(source.height * scale));

  try {
    let ctx:
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null;
    if (typeof OffscreenCanvas !== 'undefined') {
      ctx = new OffscreenCanvas(width, height).getContext('2d');
    } else {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      ctx = canvas.getContext('2d', { willReadFrequently: true });
    }
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, width, height);
    const data = ctx.getImageData(0, 0, width, height);
    return { width, height, rgba: data.data };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Small numeric helpers
// ---------------------------------------------------------------------------

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

export function smoothstep(a: number, b: number, x: number): number {
  if (a === b) return x < a ? 0 : 1;
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

/**
 * Separable box blur with clamped edges, O(n) per pass thanks to a sliding window sum.
 * Two box blurs in a row approximate a Gaussian closely enough for mask smoothing.
 */
export function boxBlur(
  src: Float32Array,
  w: number,
  h: number,
  radius: number
): Float32Array {
  const r = Math.round(radius);
  if (r <= 0) return Float32Array.from(src);

  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const inv = 1 / (2 * r + 1);

  const pass = (
    from: Float32Array,
    to: Float32Array,
    len: number,
    lines: number,
    stride: number,
    lineStride: number
  ) => {
    for (let line = 0; line < lines; line += 1) {
      const base = line * lineStride;
      let sum = 0;
      for (let k = -r; k <= r; k += 1) {
        const idx = k < 0 ? 0 : k > len - 1 ? len - 1 : k;
        sum += from[base + idx * stride];
      }
      for (let i = 0; i < len; i += 1) {
        to[base + i * stride] = sum * inv;
        const add = i + r + 1 > len - 1 ? len - 1 : i + r + 1;
        const sub = i - r < 0 ? 0 : i - r;
        sum += from[base + add * stride] - from[base + sub * stride];
      }
    }
  };

  pass(src, tmp, w, h, 1, w); // horizontal
  pass(tmp, out, h, w, w, 1); // vertical
  return out;
}

function gaussBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  return boxBlur(boxBlur(src, w, h, r), w, h, r);
}

function percentile(values: Float32Array, p: number): number {
  const sorted = Float32Array.from(values).sort();
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1))));
  return sorted[idx];
}

/** Otsu's method on values in [0, 1]: the threshold that best splits a histogram in two. */
export function otsuThreshold(values: Float32Array, bins = 64): number {
  const hist = new Float64Array(bins);
  for (let i = 0; i < values.length; i += 1) {
    hist[Math.min(bins - 1, Math.floor(clamp01(values[i]) * bins))] += 1;
  }
  const total = values.length;
  let sumAll = 0;
  for (let i = 0; i < bins; i += 1) sumAll += i * hist[i];

  let wB = 0;
  let sumB = 0;
  let best = 0;
  let bestVar = -1;
  for (let i = 0; i < bins; i += 1) {
    wB += hist[i];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += i * hist[i];
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > bestVar) {
      bestVar = between;
      best = i;
    }
  }
  return (best + 1) / bins;
}

interface Components {
  labels: Int32Array; // 0 = background, 1..count = component id
  count: number;
  area: number[];     // index = id
}

/** 4-connected component labelling of a binary image (iterative flood fill, no recursion). */
export function labelComponents(binary: Uint8Array, w: number, h: number): Components {
  const labels = new Int32Array(binary.length);
  const area: number[] = [0];
  const queue = new Int32Array(binary.length);
  let count = 0;

  for (let start = 0; start < binary.length; start += 1) {
    if (!binary[start] || labels[start]) continue;
    count += 1;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    labels[start] = count;
    let a = 0;
    while (head < tail) {
      const p = queue[head++];
      a += 1;
      const x = p % w;
      const y = (p - x) / w;
      if (x > 0 && binary[p - 1] && !labels[p - 1]) {
        labels[p - 1] = count;
        queue[tail++] = p - 1;
      }
      if (x < w - 1 && binary[p + 1] && !labels[p + 1]) {
        labels[p + 1] = count;
        queue[tail++] = p + 1;
      }
      if (y > 0 && binary[p - w] && !labels[p - w]) {
        labels[p - w] = count;
        queue[tail++] = p - w;
      }
      if (y < h - 1 && binary[p + w] && !labels[p + w]) {
        labels[p + w] = count;
        queue[tail++] = p + w;
      }
    }
    area.push(a);
  }
  return { labels, count, area };
}

/** Grows `seeds` through `allowed` (4-connectivity). Returns the reached set. */
function floodFill(
  allowed: Uint8Array,
  seeds: Uint8Array,
  w: number,
  h: number
): Uint8Array {
  const reached = new Uint8Array(allowed.length);
  const queue = new Int32Array(allowed.length);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < seeds.length; i += 1) {
    if (seeds[i] && allowed[i]) {
      reached[i] = 1;
      queue[tail++] = i;
    }
  }
  while (head < tail) {
    const p = queue[head++];
    const x = p % w;
    const y = (p - x) / w;
    const visit = (q: number) => {
      if (allowed[q] && !reached[q]) {
        reached[q] = 1;
        queue[tail++] = q;
      }
    };
    if (x > 0) visit(p - 1);
    if (x < w - 1) visit(p + 1);
    if (y > 0) visit(p - w);
    if (y < h - 1) visit(p + w);
  }
  return reached;
}

/** Fills holes: background pixels not connected to the image border become foreground. */
function fillHoles(binary: Uint8Array, w: number, h: number): Uint8Array {
  const inverse = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) inverse[i] = binary[i] ? 0 : 1;
  const border = new Uint8Array(binary.length);
  for (let x = 0; x < w; x += 1) {
    border[x] = 1;
    border[(h - 1) * w + x] = 1;
  }
  for (let y = 0; y < h; y += 1) {
    border[y * w] = 1;
    border[y * w + w - 1] = 1;
  }
  const outside = floodFill(inverse, border, w, h);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = outside[i] ? 0 : 1;
  return out;
}

// ---------------------------------------------------------------------------
// Per-pixel feature planes
// ---------------------------------------------------------------------------

interface Planes {
  w: number;
  h: number;
  r: Float32Array; // sRGB 0..1
  g: Float32Array;
  b: Float32Array;
  lum: Float32Array; // Rec.709 luma of the sRGB values, 0..1
}

function toPlanes(img: AnalysisImage): Planes {
  const n = img.width * img.height;
  const r = new Float32Array(n);
  const g = new Float32Array(n);
  const b = new Float32Array(n);
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    r[i] = img.rgba[i * 4] / 255;
    g[i] = img.rgba[i * 4 + 1] / 255;
    b[i] = img.rgba[i * 4 + 2] / 255;
    lum[i] = 0.2126 * r[i] + 0.7152 * g[i] + 0.0722 * b[i];
  }
  return { w: img.width, h: img.height, r, g, b, lum };
}

/** Hue in degrees [0, 360), saturation and value in [0, 1]. */
function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const d = mx - mn;
  let h = 0;
  if (d > 1e-6) {
    if (mx === r) h = ((g - b) / d) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, mx <= 1e-6 ? 0 : d / mx, mx];
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** sRGB -> CIE L*a*b* (D65). Distances in Lab roughly match perceived colour difference. */
function labPlanes(p: Planes): { L: Float32Array; A: Float32Array; B: Float32Array } {
  const n = p.w * p.h;
  const L = new Float32Array(n);
  const A = new Float32Array(n);
  const B = new Float32Array(n);
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  for (let i = 0; i < n; i += 1) {
    const r = srgbToLinear(p.r[i]);
    const g = srgbToLinear(p.g[i]);
    const b = srgbToLinear(p.b[i]);
    const x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
    const fx = f(x);
    const fy = f(y);
    const fz = f(z);
    L[i] = 116 * fy - 16;
    A[i] = 500 * (fx - fy);
    B[i] = 200 * (fy - fz);
  }
  return { L, A, B };
}

/** Local standard deviation of luminance over a (2r+1)^2 window = "texture" strength. */
function localStd(lum: Float32Array, w: number, h: number, r: number): Float32Array {
  const sq = new Float32Array(lum.length);
  for (let i = 0; i < lum.length; i += 1) sq[i] = lum[i] * lum[i];
  const mean = boxBlur(lum, w, h, r);
  const meanSq = boxBlur(sq, w, h, r);
  const out = new Float32Array(lum.length);
  for (let i = 0; i < lum.length; i += 1) {
    out[i] = Math.sqrt(Math.max(0, meanSq[i] - mean[i] * mean[i]));
  }
  return out;
}

/** Central-difference gradient magnitude. */
function gradientMagnitude(lum: Float32Array, w: number, h: number): Float32Array {
  const out = new Float32Array(lum.length);
  for (let y = 0; y < h; y += 1) {
    const ym = y > 0 ? y - 1 : y;
    const yp = y < h - 1 ? y + 1 : y;
    for (let x = 0; x < w; x += 1) {
      const xm = x > 0 ? x - 1 : x;
      const xp = x < w - 1 ? x + 1 : x;
      const gx = lum[y * w + xp] - lum[y * w + xm];
      const gy = lum[yp * w + x] - lum[ym * w + x];
      out[y * w + x] = Math.hypot(gx, gy);
    }
  }
  return out;
}

function binaryToFloat(bin: Uint8Array): Float32Array {
  const out = new Float32Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin[i];
  return out;
}

/** Softens a hard 0/1 region into an anti-aliased coverage map. */
function softenRegion(bin: Uint8Array, w: number, h: number, radius: number): Float32Array {
  const soft = gaussBlur(binaryToFloat(bin), w, h, radius);
  for (let i = 0; i < soft.length; i += 1) soft[i] = smoothstep(0.15, 0.85, soft[i]);
  return soft;
}

// ---------------------------------------------------------------------------
// Detectors (all return coverage planes, top-down)
// ---------------------------------------------------------------------------

/**
 * SUBJECT: frequency-tuned saliency (Achanta et al.) + sharpness + centre prior, thresholded
 * with Otsu, then cleaned with connected components and hole filling.
 *
 *   contrast  = distance in Lab between each (slightly blurred) pixel and the image's MEAN colour
 *               -> things that differ from the "average" of the picture stand out
 *   detail    = blurred gradient magnitude -> in-focus subjects have more local detail
 *   centre    = Gaussian bump in the middle -> people compose subjects near the centre
 */
export function computeSubject(img: AnalysisImage, sensitivity: number): Float32Array {
  const p = toPlanes(img);
  const { w, h } = p;
  const n = w * h;
  const sens = clamp01(sensitivity);

  const lab = labPlanes(p);
  const meanOf = (a: Float32Array) => {
    let s = 0;
    for (let i = 0; i < n; i += 1) s += a[i];
    return s / n;
  };
  const mL = meanOf(lab.L);
  const mA = meanOf(lab.A);
  const mB = meanOf(lab.B);
  const Lb = boxBlur(lab.L, w, h, 2);
  const Ab = boxBlur(lab.A, w, h, 2);
  const Bb = boxBlur(lab.B, w, h, 2);

  const contrast = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    contrast[i] = Math.hypot(Lb[i] - mL, Ab[i] - mA, Bb[i] - mB);
  }
  const detail = boxBlur(gradientMagnitude(p.lum, w, h), w, h, 3);

  const cRef = percentile(contrast, 0.98);
  const dRef = percentile(detail, 0.98);
  if (cRef < 4 && dRef < 0.01) {
    // Essentially a flat image: there is nothing to call a subject.
    return new Float32Array(n);
  }

  const sal = new Float32Array(n);
  for (let y = 0; y < h; y += 1) {
    const ny = (y + 0.5) / h - 0.5;
    for (let x = 0; x < w; x += 1) {
      const nx = (x + 0.5) / w - 0.5;
      const centre = Math.exp(-((nx * nx) / (2 * 0.35 * 0.35) + (ny * ny) / (2 * 0.4 * 0.4)));
      const i = y * w + x;
      const c = clamp01(contrast[i] / (cRef + 1e-4));
      const d = clamp01(detail[i] / (dRef + 1e-4));
      sal[i] = (0.65 * c + 0.35 * d) * (0.4 + 0.6 * centre);
    }
  }
  const salS = boxBlur(sal, w, h, 2);
  let maxSal = 1e-6;
  for (let i = 0; i < n; i += 1) maxSal = Math.max(maxSal, salS[i]);
  for (let i = 0; i < n; i += 1) salS[i] /= maxSal;

  // Higher sensitivity -> lower threshold -> larger subject
  const threshold = clamp01(otsuThreshold(salS) * (1.35 - 0.7 * sens));
  const bin = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) bin[i] = salS[i] > threshold ? 1 : 0;

  const comps = labelComponents(bin, w, h);
  if (comps.count === 0) return new Float32Array(n);

  const weight = new Float64Array(comps.count + 1);
  for (let i = 0; i < n; i += 1) {
    if (comps.labels[i]) weight[comps.labels[i]] += salS[i];
  }
  let maxWeight = 0;
  for (let c = 1; c <= comps.count; c += 1) maxWeight = Math.max(maxWeight, weight[c]);

  const minArea = 0.004 * n;
  const keep = new Uint8Array(comps.count + 1);
  for (let c = 1; c <= comps.count; c += 1) {
    keep[c] = comps.area[c] >= minArea && weight[c] >= 0.2 * maxWeight ? 1 : 0;
  }
  const kept = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) kept[i] = comps.labels[i] && keep[comps.labels[i]] ? 1 : 0;

  return softenRegion(fillHoles(kept, w, h), w, h, 2);
}

/**
 * SKY: per-pixel "skyness" from colour (blue sky, bright low-saturation overcast, warm
 * sunset hues), low texture and a top-of-frame prior. Only regions CONNECTED to the top of
 * the frame survive, which stops blue clothes or water from being selected.
 */
export function computeSky(img: AnalysisImage, sensitivity: number): Float32Array {
  const p = toPlanes(img);
  const { w, h } = p;
  const n = w * h;
  const sens = clamp01(sensitivity);
  const std = localStd(p.lum, w, h, 2);

  const score = new Float32Array(n);
  for (let y = 0; y < h; y += 1) {
    const ny = (y + 0.5) / h;
    const yWeight = 1 - smoothstep(0.5, 0.95, ny);
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      const [hue, s, v] = rgbToHsv(p.r[i], p.g[i], p.b[i]);

      const blue =
        smoothstep(170, 195, hue) *
        (1 - smoothstep(250, 275, hue)) *
        smoothstep(0.08, 0.25, s) *
        smoothstep(0.25, 0.45, v);
      const overcast = (1 - smoothstep(0.12, 0.28, s)) * smoothstep(0.55, 0.75, v);
      const warm = hue < 180 ? 1 - smoothstep(30, 55, hue) : smoothstep(310, 335, hue);
      const sunset =
        warm *
        smoothstep(0.1, 0.3, s) *
        smoothstep(0.45, 0.65, v) *
        (1 - smoothstep(0.2, 0.55, ny));

      const colour = Math.max(blue, 0.85 * overcast, 0.6 * sunset);
      const smoothness = 1 - smoothstep(0.025, 0.1, std[i]);
      score[i] = colour * (0.4 + 0.6 * smoothness) * yWeight;
    }
  }

  const threshold = 0.62 - 0.45 * sens;
  const bin = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) bin[i] = score[i] >= threshold ? 1 : 0;

  // Bridge 1-px gaps (cloud edges) before checking connectivity to the top of the frame
  const dilatedF = boxBlur(binaryToFloat(bin), w, h, 1);
  const allowed = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) allowed[i] = dilatedF[i] > 0.2 ? 1 : 0;

  const seeds = new Uint8Array(n);
  const seedRows = Math.max(2, Math.round(0.06 * h));
  let haveSeed = false;
  for (let y = 0; y < seedRows; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (bin[y * w + x]) {
        seeds[y * w + x] = 1;
        haveSeed = true;
      }
    }
  }

  if (!haveSeed) {
    // Sky might not touch the top edge (e.g. framed by a branch): take the largest candidate
    // region whose centre of mass is in the upper half and that covers >= 1% of the frame.
    const comps = labelComponents(bin, w, h);
    const sumY = new Float64Array(comps.count + 1);
    for (let i = 0; i < n; i += 1) {
      if (comps.labels[i]) sumY[comps.labels[i]] += Math.floor(i / w);
    }
    let best = 0;
    for (let c = 1; c <= comps.count; c += 1) {
      const cy = sumY[c] / comps.area[c] / h;
      if (cy < 0.5 && comps.area[c] >= 0.01 * n && comps.area[c] > (comps.area[best] ?? 0)) {
        best = c;
      }
    }
    if (best === 0) return new Float32Array(n);
    for (let i = 0; i < n; i += 1) if (comps.labels[i] === best) seeds[i] = 1;
  }

  const region = floodFill(allowed, seeds, w, h);
  const soft = softenRegion(region, w, h, 1);
  const scoreBlur = boxBlur(score, w, h, 1);
  for (let i = 0; i < n; i += 1) {
    soft[i] *= 0.55 + 0.45 * smoothstep(threshold * 0.7, threshold * 1.5, scoreBlur[i]);
  }
  return soft;
}

/**
 * PEOPLE: skin-tone detection in YCbCr (Chai & Ngan ranges), filtered by blob size, then
 * extended to nearby salient pixels (hair, clothing, body) around the detected skin.
 * Returns zeros when no skin-coloured blob of sensible size is found.
 */
export function computePeople(img: AnalysisImage, sensitivity: number): Float32Array {
  const p = toPlanes(img);
  const { w, h } = p;
  const n = w * h;
  const sens = clamp01(sensitivity);
  const widen = (sens - 0.5) * 16;

  const skin = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    const r = p.r[i] * 255;
    const g = p.g[i] * 255;
    const b = p.b[i] * 255;
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
    const [, s] = rgbToHsv(p.r[i], p.g[i], p.b[i]);
    const spread = Math.max(r, g, b) - Math.min(r, g, b);
    skin[i] =
      y > 50 &&
      cb >= 77 - widen &&
      cb <= 127 + widen &&
      cr >= 133 - widen &&
      cr <= 173 + widen &&
      r > g &&
      r > b &&
      spread > 15 &&
      s < 0.78
        ? 1
        : 0;
  }

  const skinSmooth = boxBlur(binaryToFloat(skin), w, h, 1);
  const bin = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) bin[i] = skinSmooth[i] > 0.5 ? 1 : 0;

  const comps = labelComponents(bin, w, h);
  const minArea = (0.004 - 0.003 * sens) * n;
  const kept = new Uint8Array(n);
  let any = false;
  for (let i = 0; i < n; i += 1) {
    const c = comps.labels[i];
    if (c && comps.area[c] >= minArea) {
      kept[i] = 1;
      any = true;
    }
  }
  if (!any) return new Float32Array(n);

  const minDim = Math.min(w, h);
  const skinRegion = softenRegion(kept, w, h, Math.max(1, Math.round(0.02 * minDim)));

  // Pixels of the salient subject that sit near confirmed skin are very likely the same person
  const subject = computeSubject(img, sens);
  const near = gaussBlur(binaryToFloat(kept), w, h, Math.max(2, Math.round(0.08 * minDim)));
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    out[i] = Math.max(skinRegion[i], subject[i] * smoothstep(0.03, 0.2, near[i]));
  }
  return out;
}

/**
 * DEPTH (estimated): a monocular depth *guess* from three classic cues.
 *   - position  : things lower in the frame tend to be nearer (ground plane prior)
 *   - haze      : distant things are paler, less saturated and lower contrast
 *   - defocus   : with a shallow depth of field, blurry areas are usually far from the subject
 * 0 = nearest, 1 = farthest, normalised to the 2nd..98th percentile range.
 */
export function computeDepthMap(img: AnalysisImage): Float32Array {
  const p = toPlanes(img);
  const { w, h } = p;
  const n = w * h;
  const std = localStd(p.lum, w, h, 2);
  const grad = boxBlur(gradientMagnitude(p.lum, w, h), w, h, 3);

  const depth = new Float32Array(n);
  for (let y = 0; y < h; y += 1) {
    const position = 1 - (y + 0.5) / h;
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      const [, s, v] = rgbToHsv(p.r[i], p.g[i], p.b[i]);
      const haze =
        0.5 * (1 - s) + 0.3 * smoothstep(0.5, 0.9, v) + 0.2 * (1 - smoothstep(0.02, 0.1, std[i]));
      const defocus = 1 - smoothstep(0.01, 0.06, grad[i]);
      depth[i] = 0.55 * position + 0.25 * haze + 0.2 * defocus;
    }
  }

  const smooth = gaussBlur(depth, w, h, 3);
  const lo = percentile(smooth, 0.02);
  const hi = percentile(smooth, 0.98);
  const span = Math.max(1e-4, hi - lo);
  for (let i = 0; i < n; i += 1) smooth[i] = clamp01((smooth[i] - lo) / span);
  return smooth;
}

/** Turns a depth map into a mask that is 1 between near and far, with soft shoulders. */
export function depthRangeCoverage(
  depth: Float32Array,
  nearDepth: number,
  farDepth: number,
  smoothness: number
): Float32Array {
  const sm = Math.max(0.01, smoothness);
  const out = new Float32Array(depth.length);
  for (let i = 0; i < depth.length; i += 1) {
    const d = depth[i];
    const up = nearDepth <= 0.001 ? 1 : smoothstep(nearDepth - sm, nearDepth + sm * 0.5, d);
    const dn = farDepth >= 0.999 ? 1 : 1 - smoothstep(farDepth - sm * 0.5, farDepth + sm, d);
    out[i] = clamp01(up * dn);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Public API with caching
// ---------------------------------------------------------------------------

function num(params: Record<string, unknown>, key: string, fallback: number): number {
  const v = params[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

const stageCache = new WeakMap<AnalysisImage, Map<string, Float32Array>>();
const byteCache = new WeakMap<AnalysisImage, Map<string, Uint8Array>>();

function cached<T>(
  store: WeakMap<AnalysisImage, Map<string, T>>,
  img: AnalysisImage,
  key: string,
  compute: () => T
): T {
  let map = store.get(img);
  if (!map) {
    map = new Map();
    store.set(img, map);
  }
  const hit = map.get(key);
  if (hit) return hit;
  const value = compute();
  // Keep the cache small: masks are cheap to recompute, but sliders generate many keys.
  if (map.size > 24) map.delete(map.keys().next().value as string);
  map.set(key, value);
  return value;
}

export function isAutoMaskKind(type: MaskShapeType): type is AutoMaskKind {
  return (
    type === 'subject' ||
    type === 'sky' ||
    type === 'background' ||
    type === 'people' ||
    type === 'depth'
  );
}

/** Coverage plane (top-down, 0..1) for an auto mask kind. */
export function computeAutoMaskTopDown(
  kind: AutoMaskKind,
  img: AnalysisImage,
  params: Record<string, unknown> = {}
): Float32Array {
  const sens = Math.round(clamp01(num(params, 'sensitivity', 0.5)) * 100) / 100;

  const subject = () =>
    cached(stageCache, img, `subject:${sens}`, () => computeSubject(img, sens));

  switch (kind) {
    case 'subject':
      return subject();
    case 'background': {
      const s = subject();
      const out = new Float32Array(s.length);
      for (let i = 0; i < s.length; i += 1) out[i] = 1 - s[i];
      return out;
    }
    case 'sky':
      return cached(stageCache, img, `sky:${sens}`, () => computeSky(img, sens));
    case 'people':
      return cached(stageCache, img, `people:${sens}`, () => computePeople(img, sens));
    case 'depth': {
      const depthMap = cached(stageCache, img, 'depthmap', () => computeDepthMap(img));
      return depthRangeCoverage(
        depthMap,
        num(params, 'nearDepth', 0),
        num(params, 'farDepth', 0.45),
        num(params, 'smoothness', 0.12)
      );
    }
  }
}

/**
 * Same as computeAutoMaskTopDown, quantised to bytes in OpenGL row order (row 0 = bottom)
 * and cached per (image, kind, parameters).
 */
export function computeAutoMaskBytesGl(
  kind: AutoMaskKind,
  img: AnalysisImage,
  params: Record<string, unknown> = {}
): Uint8Array {
  const key = `${kind}:${JSON.stringify(params)}`;
  return cached(byteCache, img, key, () => {
    const plane = computeAutoMaskTopDown(kind, img, params);
    const { width: w, height: h } = img;
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) {
      const dst = (h - 1 - y) * w;
      const src = y * w;
      for (let x = 0; x < w; x += 1) {
        out[dst + x] = Math.round(clamp01(plane[src + x]) * 255);
      }
    }
    return out;
  });
}
