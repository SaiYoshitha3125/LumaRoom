import { describe, it, expect } from 'vitest';
import { extractLabStatsFromRgba, srgbToLab } from '@/lib/colorMatch';
import {
  BUILT_IN_LUTS,
  packCubeLutToRgba8,
  parseCubeLut,
} from '@/lib/cubeLut';
import { applyPresetToSettings } from '@/lib/presets';
import {
  decodeEditRecipe,
  encodeEditRecipe,
  generateQrMatrix,
} from '@/lib/recipeQr';
import { createDefaultEditSettings } from '@/types/models';
import {
  computeHistogramBins,
  VECTORSCOPE_SIZE,
} from '@/workers/histogram.worker';

describe('Cinema 3D .cube LUT parser & packer', () => {
  it('parses a valid 2x2x2 .cube LUT and packs it into (N*N) x N RGBA8 strip', () => {
    const cubeText = [
      '# Identity 2x2x2 cube',
      'TITLE "Test Identity"',
      'LUT_3D_SIZE 2',
      '0.0 0.0 0.0',
      '1.0 0.0 0.0',
      '0.0 1.0 0.0',
      '1.0 1.0 0.0',
      '0.0 0.0 1.0',
      '1.0 0.0 1.0',
      '0.0 1.0 1.0',
      '1.0 1.0 1.0',
    ].join('\n');

    const parsed = parseCubeLut(cubeText, 'fallback.cube');
    expect(parsed.name).toBe('Test Identity');
    expect(parsed.size).toBe(2);
    expect(parsed.data).toHaveLength(2 * 2 * 2 * 3);

    const packed = packCubeLutToRgba8(parsed.size, parsed.data);
    expect(packed.width).toBe(4);
    expect(packed.height).toBe(2);
    // Lattice (r=1, g=1, b=1) lives at x = 1*2 + 1 = 3, y = 1 -> white (255,255,255)
    const idx = (1 * 4 + 3) * 4;
    expect(packed.pixels[idx]).toBe(255);
    expect(packed.pixels[idx + 1]).toBe(255);
    expect(packed.pixels[idx + 2]).toBe(255);
  });

  it('builds all 3 procedural cinema LUTs cleanly', () => {
    expect(BUILT_IN_LUTS).toHaveLength(3);
    for (const desc of BUILT_IN_LUTS) {
      const lut = desc.build();
      expect(lut.size).toBe(17);
      expect(lut.data).toHaveLength(17 * 17 * 17 * 3);
    }
  });
});

describe('Reference Color Match (CIE L*a*b* stats)', () => {
  it('extracts accurate Lab mean for neutral mid-grey and vivid warm pixels', () => {
    const [L, a, b] = srgbToLab(1, 1, 1);
    expect(L).toBeCloseTo(100, 0);
    expect(Math.abs(a)).toBeLessThan(0.5);
    expect(Math.abs(b)).toBeLessThan(0.5);

    // 4 orange-warm pixels -> positive a* and positive b*
    const warmRgba = new Uint8ClampedArray([
      240, 140, 60, 255,
      240, 140, 60, 255,
      235, 135, 55, 255,
      245, 145, 65, 255,
    ]);
    const stats = extractLabStatsFromRgba(warmRgba, 4);
    expect(stats.meanL).toBeGreaterThan(50);
    expect(stats.meanA).toBeGreaterThan(15);
    expect(stats.meanB).toBeGreaterThan(30);
  });
});

describe('Shareable Edit Recipe & QR Code Generator', () => {
  it('round-trips non-default edits through compact LR1 recipe codes and generates a QR matrix', () => {
    const edited = createDefaultEditSettings();
    edited.exposure = 0.75;
    edited.contrast = 22;
    edited.effects.halationAmount = 45;
    edited.effects.bloomAmount = 30;

    const code = encodeEditRecipe(edited);
    expect(code.startsWith('LR1:')).toBe(true);

    const decoded = decodeEditRecipe(code);
    expect(decoded.exposure).toBe(0.75);
    expect(decoded.contrast).toBe(22);
    expect(decoded.effects?.halationAmount).toBe(45);

    const qr = generateQrMatrix(code);
    expect(qr).not.toBeNull();
    expect(qr!.size).toBeGreaterThanOrEqual(21);
    expect(qr!.modules).toHaveLength(qr!.size * qr!.size);
    // Top-left finder pattern corner (0,0) is always dark (1)
    expect(qr!.modules[0]).toBe(1);
  });
});

describe('Preset Intensity Scaling & Vectorscope', () => {
  it('scales preset sliders proportionally at 50% and 150% intensity', () => {
    const base = createDefaultEditSettings();
    const preset = { exposure: 1.0, contrast: 40, vibrance: 20 };

    const half = applyPresetToSettings(base, preset, 50);
    expect(half.exposure).toBeCloseTo(0.5, 2);
    expect(half.contrast).toBe(20);
    expect(half.vibrance).toBe(10);

    const boosted = applyPresetToSettings(base, preset, 150);
    expect(boosted.exposure).toBeCloseTo(1.5, 2);
    expect(boosted.contrast).toBe(60);
    expect(boosted.vibrance).toBe(30);
  });

  it('populates the 64x64 Vectorscope chroma scatter grid alongside RGB histograms', () => {
    const pixels = new Uint8Array([
      255, 0, 0, 255, // pure red -> high +Cr
      0, 0, 255, 255, // pure blue -> high +Cb
    ]);
    const hist = computeHistogramBins(pixels, 2);
    expect(hist.vectorscope!).toHaveLength(VECTORSCOPE_SIZE * VECTORSCOPE_SIZE);
    expect(hist.vectorscopeMax!).toBeGreaterThanOrEqual(1);
  });
});
