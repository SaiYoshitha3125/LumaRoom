import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import {
  applyPresetToSettings,
  BUILT_IN_PRESETS,
  computeAutoSettings,
  mergeSelectedEditGroups,
} from '@/lib/presets';
import { createDefaultEditSettings } from '@/types/models';
import type { HistogramData } from '@/workers/histogram.worker';

function makeHistogram(peakBin: number, spread = 15): HistogramData {
  const r = new Uint32Array(256);
  const g = new Uint32Array(256);
  const b = new Uint32Array(256);
  const luma = new Uint32Array(256);

  for (let i = Math.max(0, peakBin - spread); i <= Math.min(255, peakBin + spread); i += 1) {
    r[i] = 100;
    g[i] = 100;
    b[i] = 100;
    luma[i] = 100;
  }

  return {
    r,
    g,
    b,
    luma,
    maxCount: 100,
    shadowClipPercent: peakBin < 20 ? 5 : 0,
    highlightClipPercent: peakBin > 235 ? 5 : 0,
    shadowClipped: peakBin < 20,
    highlightClipped: peakBin > 235,
  };
}

describe('Built-in Presets & applyPresetToSettings', () => {
  it('ships at least 15 built-in presets with unique IDs and preserves framing', () => {
    expect(BUILT_IN_PRESETS.length).toBeGreaterThanOrEqual(15);
    const ids = new Set(BUILT_IN_PRESETS.map((p) => p.id));
    expect(ids.size).toBe(BUILT_IN_PRESETS.length);

    const current = createDefaultEditSettings();
    current.crop = {
      x: 0.1,
      y: 0.1,
      width: 0.8,
      height: 0.8,
      angle: 3.5,
      aspectRatio: '4:5',
    };

    const bwPreset = BUILT_IN_PRESETS.find((p) => p.id === 'builtin-bw-punch')!;
    const applied = applyPresetToSettings(current, bwPreset.settings);

    expect(applied.saturation).toBe(-100);
    expect(applied.contrast).toBe(42);
    // Framing must remain intact
    expect(applied.crop).toEqual(current.crop);
  });
});

describe('mergeSelectedEditGroups (Copy / Paste / Sync)', () => {
  it('copies only the checked groups and leaves unchecked groups untouched', () => {
    const source = createDefaultEditSettings();
    source.temperature = 35;
    source.exposure = 1.25;
    source.saturation = 40;
    source.crop.angle = 5;

    const target = createDefaultEditSettings();
    target.temperature = -10;
    target.exposure = -0.5;
    target.saturation = -20;
    target.crop.angle = 0;

    // Copy ONLY whiteBalance + tone (not presence or crop)
    const merged = mergeSelectedEditGroups(target, source, [
      'whiteBalance',
      'tone',
    ]);

    expect(merged.temperature).toBe(35);
    expect(merged.exposure).toBe(1.25);
    expect(merged.saturation).toBe(-20); // untouched
    expect(merged.crop.angle).toBe(0);   // untouched
  });
});

describe('computeAutoSettings (Histogram Auto-Tone)', () => {
  it('lifts exposure and shadows on an underexposed dark histogram', () => {
    const darkHist = makeHistogram(30, 18);
    const auto = computeAutoSettings(darkHist, createDefaultEditSettings());
    expect(auto.exposure).toBeGreaterThan(0.4);
    expect(auto.shadows).toBeGreaterThan(0);
  });

  it('lowers exposure and recovers highlights on an overexposed bright histogram', () => {
    const brightHist = makeHistogram(238, 12);
    const auto = computeAutoSettings(brightHist, createDefaultEditSettings());
    expect(auto.exposure).toBeLessThan(-0.4);
    expect(auto.highlights).toBeLessThan(0);
  });
});
