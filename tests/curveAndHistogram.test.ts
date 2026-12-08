import { describe, it, expect } from 'vitest';
import {
  buildCurveLutData,
  buildMonotoneSpline,
  computeHslBandWeightsFromRgb,
  evaluateParametricCurve,
  LUT_SIZE,
  sampleMonotoneSpline,
} from '@/lib/curveSpline';
import { createDefaultEditSettings } from '@/types/models';
import { computeHistogramBins } from '@/workers/histogram.worker';

describe('Fritsch–Carlson Monotone Cubic Spline', () => {
  it('interpolates knots exactly and guarantees zero overshoot on steep S-curves', () => {
    const knots = [
      { x: 0, y: 0 },
      { x: 0.3, y: 0.05 },
      { x: 0.5, y: 0.95 },
      { x: 1, y: 1 },
    ];
    const spline = buildMonotoneSpline(knots);

    // Must pass through every knot
    for (const k of knots) {
      expect(sampleMonotoneSpline(spline, k.x)).toBeCloseTo(k.y, 5);
    }

    // Must remain strictly non-decreasing (monotone) with zero overshoot anywhere
    let prev = -1;
    for (let i = 0; i <= 100; i += 1) {
      const y = sampleMonotoneSpline(spline, i / 100);
      expect(y).toBeGreaterThanOrEqual(prev - 1e-6);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(1);
      prev = y;
    }
  });
});

describe('Parametric curve & 1D GPU LUT builder', () => {
  it('pins endpoints at 0 and 1 and shifts tonal zones smoothly', () => {
    const lifted = { highlights: 0, lights: 60, darks: -40, shadows: 0 };
    expect(evaluateParametricCurve(lifted, 0)).toBeCloseTo(0, 6);
    expect(evaluateParametricCurve(lifted, 1)).toBeCloseTo(1, 6);
    expect(evaluateParametricCurve(lifted, 0.65)).toBeGreaterThan(0.65);
    expect(evaluateParametricCurve(lifted, 0.35)).toBeLessThan(0.35);
  });

  it('packs 256×4 RGBA LUT with independent R/G/B and Master A channels', () => {
    const settings = createDefaultEditSettings();
    settings.toneCurveMode = 'point';
    settings.pointCurves.rgb = [
      { x: 0, y: 0.1 },
      { x: 1, y: 0.9 },
    ];
    settings.pointCurves.red = [
      { x: 0, y: 0 },
      { x: 0.5, y: 0.7 },
      { x: 1, y: 1 },
    ];

    const lut = buildCurveLutData(settings);
    expect(lut.length).toBe(LUT_SIZE * 4);
    // At x=0: Master A is lifted to 0.1 (matte fade), while Red starts at 0
    expect(lut[3]).toBeCloseTo(0.1, 4);
    expect(lut[0]).toBeCloseTo(0, 4);
    // At x≈0.5 (index 128): Red is boosted around 0.7
    expect(lut[128 * 4 + 0]).toBeGreaterThan(0.68);
  });
});

describe('HSL Targeted Adjustment band weighting', () => {
  it('assigns full weight to pure primaries and zero weight to neutral greys', () => {
    const redW = computeHslBandWeightsFromRgb(0.8, 0.1, 0.1);
    expect(redW.red).toBeCloseTo(1, 4);

    const yellowW = computeHslBandWeightsFromRgb(0.8, 0.8, 0.1);
    expect(yellowW.yellow).toBeCloseTo(1, 4);

    const greyW = computeHslBandWeightsFromRgb(0.5, 0.5, 0.5);
    const totalGrey = Object.values(greyW).reduce((a, b) => a + b, 0);
    expect(totalGrey).toBe(0);
  });
});

describe('Histogram worker binning & clipping detection', () => {
  it('counts RGB/Luma bins accurately and flags shadow & highlight clipping', () => {
    // 4 pixels: pure black, mid grey (128), pure red (255,0,0), pure white (255,255,255)
    const rgba = new Uint8Array([
      0, 0, 0, 255,
      128, 128, 128, 255,
      255, 0, 0, 255,
      255, 255, 255, 255,
    ]);
    const hist = computeHistogramBins(rgba, 4);

    expect(hist.r[0]).toBe(1);
    expect(hist.r[128]).toBe(1);
    expect(hist.r[255]).toBe(2);
    expect(hist.g[0]).toBe(2);
    expect(hist.luma[128]).toBe(1);

    // 1 of 4 pixels is shadow-clipped (25%), 2 of 4 have at least one channel at 255 (50%)
    expect(hist.shadowClipPercent).toBeCloseTo(25, 3);
    expect(hist.highlightClipPercent).toBeCloseTo(50, 3);
    expect(hist.shadowClipped).toBe(true);
    expect(hist.highlightClipped).toBe(true);
  });
});
