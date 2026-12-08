import type { CurvePoint, EditSettings, HslBand } from '@/types/models';

export const LUT_SIZE = 256;

export const HSL_BAND_ORDER: HslBand[] = [
  'red',
  'orange',
  'yellow',
  'green',
  'aqua',
  'blue',
  'purple',
  'magenta',
];

// Hue center angles (degrees in [0, 360)) matching our GPU HSL shader
export const HSL_BAND_CENTERS_DEG = [0, 30, 60, 120, 180, 220, 275, 320] as const;

export interface MonotoneSpline {
  xs: number[];
  ys: number[];
  ms: number[]; // Clamped tangents per knot
}

/**
 * Constructs a Fritsch–Carlson Monotone Cubic Hermite Spline through control points.
 *
 * Why Fritsch–Carlson instead of standard Catmull–Rom or natural cubic splines?
 * Standard cubic splines can overshoot between adjacent control points (producing
 * negative slopes / solarized tonal inversions or dipping below 0 / above 1).
 * Fritsch–Carlson clamps tangent magnitudes so alpha^2 + beta^2 <= 9, mathematically
 * guaranteeing that monotone input knots ALWAYS produce a monotone curve with zero overshoot.
 */
export function buildMonotoneSpline(rawPoints: CurvePoint[]): MonotoneSpline {
  // Sort by x and deduplicate points that are virtually identical in x
  const sorted = [...rawPoints]
    .map((p) => ({
      x: Math.max(0, Math.min(1, p.x)),
      y: Math.max(0, Math.min(1, p.y)),
    }))
    .sort((a, b) => a.x - b.x);

  const pts: CurvePoint[] = [];
  for (const p of sorted) {
    if (pts.length === 0 || p.x - pts[pts.length - 1].x > 1e-4) {
      pts.push(p);
    } else {
      // Average/overwrite near-duplicate x knot
      pts[pts.length - 1] = p;
    }
  }

  if (pts.length === 0) {
    return { xs: [0, 1], ys: [0, 1], ms: [1, 1] };
  }
  if (pts.length === 1) {
    return { xs: [0, 1], ys: [pts[0].y, pts[0].y], ms: [0, 0] };
  }

  const n = pts.length;
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const deltas = new Array<number>(n - 1);

  for (let i = 0; i < n - 1; i += 1) {
    const dx = xs[i + 1] - xs[i];
    deltas[i] = dx > 1e-6 ? (ys[i + 1] - ys[i]) / dx : 0;
  }

  // Initial tangents: one-sided at endpoints, average of adjacent secants inside
  const ms = new Array<number>(n);
  ms[0] = deltas[0];
  ms[n - 1] = deltas[n - 2];

  for (let i = 1; i < n - 1; i += 1) {
    if (deltas[i - 1] * deltas[i] <= 0) {
      // Local extremum or flat segment -> force zero slope to prevent overshoot
      ms[i] = 0;
    } else {
      ms[i] = 0.5 * (deltas[i - 1] + deltas[i]);
    }
  }

  // Fritsch–Carlson monotonicity enforcement pass
  for (let i = 0; i < n - 1; i += 1) {
    const d = deltas[i];
    if (Math.abs(d) < 1e-6) {
      ms[i] = 0;
      ms[i + 1] = 0;
      continue;
    }

    const alpha = ms[i] / d;
    const beta = ms[i + 1] / d;
    const hyp = Math.hypot(alpha, beta);
    if (hyp > 3) {
      const tau = 3 / hyp;
      ms[i] = tau * alpha * d;
      ms[i + 1] = tau * beta * d;
    }
  }

  return { xs, ys, ms };
}

export function sampleMonotoneSpline(spline: MonotoneSpline, x: number): number {
  const { xs, ys, ms } = spline;
  const n = xs.length;

  if (x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];

  // Binary search for interval [xs[lo], xs[lo + 1]] containing x
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= x) lo = mid;
    else hi = mid;
  }

  const h = xs[lo + 1] - xs[lo];
  if (h <= 1e-6) return ys[lo];

  const t = (x - xs[lo]) / h;
  const t2 = t * t;
  const t3 = t2 * t;

  // Cubic Hermite basis polynomials
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;

  const y = h00 * ys[lo] + h10 * h * ms[lo] + h01 * ys[lo + 1] + h11 * h * ms[lo + 1];
  return Math.max(0, Math.min(1, y));
}

/**
 * Smooth 4-zone parametric tone curve over [0, 1].
 * Each slider (-100..100) drives a smooth bell-shaped basis function centered on
 * Shadows (0.15), Darks (0.37), Lights (0.63), and Highlights (0.85), pinned at 0 and 1.
 */
export function evaluateParametricCurve(
  parametric: EditSettings['parametricCurve'],
  x: number
): number {
  const clampedX = Math.max(0, Math.min(1, x));
  const pin = Math.sin(Math.PI * clampedX); // vanishes smoothly at x=0 and x=1

  const gauss = (center: number, sigma: number) =>
    Math.exp(-0.5 * Math.pow((clampedX - center) / sigma, 2));

  const wShadows = gauss(0.14, 0.14) * pin;
  const wDarks = gauss(0.36, 0.18) * pin;
  const wLights = gauss(0.64, 0.18) * pin;
  const wHighlights = gauss(0.86, 0.14) * pin;

  const delta =
    (parametric.shadows / 100) * 0.22 * wShadows +
    (parametric.darks / 100) * 0.22 * wDarks +
    (parametric.lights / 100) * 0.22 * wLights +
    (parametric.highlights / 100) * 0.22 * wHighlights;

  return Math.max(0, Math.min(1, clampedX + delta));
}

/**
 * Bakes all 4 tone curves into a 256×1 RGBA Float32Array for a 1D GPU LUT texture:
 *   R channel = Red point curve
 *   G channel = Green point curve
 *   B channel = Blue point curve
 *   A channel = Master RGB curve (Parametric OR RGB Point curve depending on toneCurveMode)
 */
export function buildCurveLutData(settings: EditSettings): Float32Array {
  const lut = new Float32Array(LUT_SIZE * 4);

  const rgbSpline = buildMonotoneSpline(settings.pointCurves.rgb);
  const redSpline = buildMonotoneSpline(settings.pointCurves.red);
  const greenSpline = buildMonotoneSpline(settings.pointCurves.green);
  const blueSpline = buildMonotoneSpline(settings.pointCurves.blue);

  const useParametric = settings.toneCurveMode === 'parametric';

  for (let i = 0; i < LUT_SIZE; i += 1) {
    const x = i / (LUT_SIZE - 1);
    const masterVal = useParametric
      ? evaluateParametricCurve(settings.parametricCurve, x)
      : sampleMonotoneSpline(rgbSpline, x);

    lut[i * 4 + 0] = sampleMonotoneSpline(redSpline, x);
    lut[i * 4 + 1] = sampleMonotoneSpline(greenSpline, x);
    lut[i * 4 + 2] = sampleMonotoneSpline(blueSpline, x);
    lut[i * 4 + 3] = masterVal;
  }

  return lut;
}

/**
 * Converts a linear RGB pixel to hue in degrees [0, 360) and computes its
 * smooth piecewise-linear weights across the 8 HSL colour bands.
 * Used by the Targeted Adjustment Tool (TAT) when dragging directly on the photo.
 */
export function computeHslBandWeightsFromRgb(
  r: number,
  g: number,
  b: number
): Record<HslBand, number> {
  const weights: Record<HslBand, number> = {
    red: 0,
    orange: 0,
    yellow: 0,
    green: 0,
    aqua: 0,
    blue: 0,
    purple: 0,
    magenta: 0,
  };

  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  const delta = maxC - minC;

  // Achromatic / neutral pixels don't belong strongly to any single hue band
  if (delta < 1e-4) {
    return weights;
  }

  let hueDeg = 0;
  if (maxC === r) {
    hueDeg = 60 * (((g - b) / delta) % 6);
  } else if (maxC === g) {
    hueDeg = 60 * ((b - r) / delta + 2);
  } else {
    hueDeg = 60 * ((r - g) / delta + 4);
  }
  if (hueDeg < 0) hueDeg += 360;

  // Find the two bracketing band centers around the 360° circle
  const centers = HSL_BAND_CENTERS_DEG;
  const count = centers.length;

  for (let i = 0; i < count; i += 1) {
    const c0 = centers[i];
    const c1 = i === count - 1 ? 360 : centers[i + 1];
    if (hueDeg >= c0 && hueDeg <= c1) {
      const span = c1 - c0;
      const t = span > 0 ? (hueDeg - c0) / span : 0;
      const band0 = HSL_BAND_ORDER[i];
      const band1 = HSL_BAND_ORDER[(i + 1) % count];
      weights[band0] = 1 - t;
      weights[band1] = t;
      break;
    }
  }

  return weights;
}
