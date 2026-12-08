import { describe, it, expect } from 'vitest';
import {
  estimateWhiteBalanceFromLinearRgb,
  hasNonDefaultEdits,
  linearToSrgb,
  srgbToLinear,
  whiteBalanceMultipliers,
} from '@/lib/colorMath';
import { createDefaultEditSettings } from '@/types/models';

describe('sRGB <-> Linear transfer functions (IEC 61966-2-1)', () => {
  it('round-trips linear and gamma-encoded sRGB accurately across full range', () => {
    const samples = [0, 0.01, 0.04045, 0.18, 0.5, 0.73, 1.0];
    for (const s of samples) {
      const lin = srgbToLinear(s);
      const back = linearToSrgb(lin);
      expect(back).toBeCloseTo(s, 5);
    }
    // 0.5 sRGB is ~0.214 in linear light (not 0.5!)
    expect(srgbToLinear(0.5)).toBeCloseTo(0.21404, 4);
  });
});

describe('Linear White Balance & Eyedropper solver', () => {
  it('returns identity [1, 1, 1] at Temp=0, Tint=0 and preserves Rec.709 luminance', () => {
    const [r0, g0, b0] = whiteBalanceMultipliers(0, 0);
    expect(r0).toBeCloseTo(1, 6);
    expect(g0).toBeCloseTo(1, 6);
    expect(b0).toBeCloseTo(1, 6);

    for (const [temp, tint] of [
      [50, 0],
      [-60, 25],
      [80, -40],
      [-100, -100],
    ]) {
      const [r, g, b] = whiteBalanceMultipliers(temp, tint);
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      expect(luma).toBeCloseTo(1.0, 5);
    }
  });

  it('neutralizes a cool/green-cast linear pixel via estimateWhiteBalanceFromLinearRgb', () => {
    // Simulated cool tungsten-mismatch grey card (too much blue & slightly green)
    const sample = { r: 0.22, g: 0.30, b: 0.36 };
    const { temperature, tint } = estimateWhiteBalanceFromLinearRgb(
      sample.r,
      sample.g,
      sample.b
    );

    // Should warm (+temp) and add magenta (+tint) to cancel blue + green cast
    expect(temperature).toBeGreaterThan(0);
    expect(tint).toBeGreaterThan(0);

    const [mr, mg, mb] = whiteBalanceMultipliers(temperature, tint);
    const outR = sample.r * mr;
    const outG = sample.g * mg;
    const outB = sample.b * mb;

    // Neutralized channels should agree closely (within rounding of integer slider steps)
    expect(Math.abs(outR - outG)).toBeLessThan(0.01);
    expect(Math.abs(outG - outB)).toBeLessThan(0.01);
  });
});

describe('hasNonDefaultEdits', () => {
  it('returns false for defaults and true when any slider changes', () => {
    const settings = createDefaultEditSettings();
    expect(hasNonDefaultEdits(settings)).toBe(false);

    settings.exposure = 0.5;
    expect(hasNonDefaultEdits(settings)).toBe(true);
  });
});
