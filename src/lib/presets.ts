import { cloneMask } from '@/lib/maskHelpers';
import {
  createDefaultEditSettings,
  type EditSettings,
  type Preset,
} from '@/types/models';
import type { HistogramData } from '@/workers/histogram.worker';

export type EditGroupKey =
  | 'whiteBalance'
  | 'tone'
  | 'presence'
  | 'toneCurve'
  | 'hsl'
  | 'colorGrading'
  | 'detail'
  | 'crop'
  | 'transform'
  | 'effects'
  | 'calibration'
  | 'masks';

export const EDIT_GROUPS: Array<{ key: EditGroupKey; label: string }> = [
  { key: 'whiteBalance', label: 'White Balance (Temp, Tint)' },
  { key: 'tone', label: 'Tone (Exposure, Contrast, Highlights, Shadows, Whites, Blacks)' },
  { key: 'presence', label: 'Presence (Texture, Clarity, Dehaze, Vibrance, Saturation)' },
  { key: 'toneCurve', label: 'Tone Curve (Parametric & Point Curves)' },
  { key: 'hsl', label: 'HSL / Color (8 Colour Bands)' },
  { key: 'colorGrading', label: 'Color Grading (4 Wheels, Blending, Balance)' },
  { key: 'detail', label: 'Detail (Sharpening & Noise Reduction)' },
  { key: 'crop', label: 'Crop & Straighten' },
  { key: 'transform', label: 'Transform & Perspective' },
  { key: 'effects', label: 'Effects (Post-Crop Vignette & Grain)' },
  { key: 'calibration', label: 'Camera Calibration Profile' },
  { key: 'masks', label: 'Local Adjustment Masks (Subject, Sky, Brush, Gradients)' },
];

export const DEFAULT_COPY_GROUPS: EditGroupKey[] = [
  'whiteBalance',
  'tone',
  'presence',
  'toneCurve',
  'hsl',
  'colorGrading',
  'detail',
  'effects',
  'calibration',
];

function makePreset(
  id: string,
  name: string,
  group: string,
  settings: Partial<EditSettings>
): Preset {
  return {
    id,
    name,
    group,
    isBuiltIn: true,
    settings,
    createdAt: 0,
  };
}

const zeroHsl = () => ({
  red: 0,
  orange: 0,
  yellow: 0,
  green: 0,
  aqua: 0,
  blue: 0,
  purple: 0,
  magenta: 0,
});

/**
 * 16 curated built-in Lightroom-inspired presets grouped into 5 folders.
 * Every preset leaves Crop & Transform untouched so framing is preserved on hover/apply.
 */
export const BUILT_IN_PRESETS: Preset[] = [
  // --- B&W ---
  makePreset('builtin-bw-punch', 'High-Contrast B&W', 'B&W', {
    saturation: -100,
    contrast: 42,
    highlights: -18,
    shadows: -12,
    whites: 28,
    blacks: -22,
    clarity: 28,
    effects: {
      vignetteAmount: -22,
      vignetteMidpoint: 48,
      vignetteRoundness: 0,
      vignetteFeather: 65,
      grainAmount: 18,
      grainSize: 28,
      grainRoughness: 55,
    },
  }),
  makePreset('builtin-bw-silver', 'Silver Matte B&W', 'B&W', {
    saturation: -100,
    contrast: 18,
    shadows: 15,
    highlights: -10,
    clarity: 12,
    toneCurveMode: 'point',
    pointCurves: {
      rgb: [
        { x: 0, y: 0.08 },
        { x: 0.25, y: 0.22 },
        { x: 0.75, y: 0.78 },
        { x: 1, y: 0.94 },
      ],
      red: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
      green: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
      blue: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
    },
    effects: {
      vignetteAmount: -14,
      vignetteMidpoint: 52,
      vignetteRoundness: 10,
      vignetteFeather: 70,
      grainAmount: 30,
      grainSize: 35,
      grainRoughness: 60,
    },
  }),
  makePreset('builtin-bw-selenium', 'Warm Selenium B&W', 'B&W', {
    saturation: -100,
    contrast: 26,
    blacks: -14,
    whites: 18,
    colorGrading: {
      shadows: { hue: 32, saturation: 18, luminance: -6 },
      midtones: { hue: 38, saturation: 10, luminance: 0 },
      highlights: { hue: 44, saturation: 8, luminance: 4 },
      global: { hue: 0, saturation: 0, luminance: 0 },
      blending: 60,
      balance: -10,
    },
  }),

  // --- Cinematic ---
  makePreset('builtin-cine-teal-orange', 'Cinematic Teal & Orange', 'Cinematic', {
    contrast: 22,
    highlights: -25,
    shadows: 16,
    blacks: -12,
    clarity: 15,
    vibrance: 18,
    saturation: -8,
    hsl: {
      hue: { ...zeroHsl(), orange: -6, yellow: -22, aqua: -15, blue: -18 },
      saturation: { ...zeroHsl(), orange: 18, green: -35, aqua: 12, blue: 15 },
      luminance: { ...zeroHsl(), orange: 8, blue: -12 },
    },
    colorGrading: {
      shadows: { hue: 196, saturation: 32, luminance: -5 },
      midtones: { hue: 34, saturation: 10, luminance: 0 },
      highlights: { hue: 38, saturation: 26, luminance: 4 },
      global: { hue: 0, saturation: 0, luminance: 0 },
      blending: 55,
      balance: -8,
    },
    effects: {
      vignetteAmount: -20,
      vignetteMidpoint: 45,
      vignetteRoundness: -15,
      vignetteFeather: 70,
      grainAmount: 14,
      grainSize: 22,
      grainRoughness: 45,
    },
  }),
  makePreset('builtin-cine-moody-dark', 'Moody Dark', 'Cinematic', {
    exposure: -0.35,
    contrast: 28,
    highlights: -35,
    shadows: -18,
    blacks: -16,
    clarity: 22,
    dehaze: 15,
    vibrance: -15,
    saturation: -18,
    colorGrading: {
      shadows: { hue: 215, saturation: 22, luminance: -10 },
      midtones: { hue: 205, saturation: 8, luminance: -4 },
      highlights: { hue: 45, saturation: 12, luminance: 0 },
      global: { hue: 0, saturation: 0, luminance: 0 },
      blending: 50,
      balance: -15,
    },
    effects: {
      vignetteAmount: -32,
      vignetteMidpoint: 42,
      vignetteRoundness: 0,
      vignetteFeather: 72,
      grainAmount: 16,
      grainSize: 25,
      grainRoughness: 50,
    },
  }),
  makePreset('builtin-cine-neon', 'Cyberpunk Night', 'Cinematic', {
    temperature: -14,
    tint: 16,
    contrast: 30,
    highlights: -20,
    shadows: 24,
    clarity: 26,
    vibrance: 32,
    colorGrading: {
      shadows: { hue: 200, saturation: 36, luminance: -4 },
      midtones: { hue: 295, saturation: 16, luminance: 0 },
      highlights: { hue: 325, saturation: 28, luminance: 5 },
      global: { hue: 0, saturation: 0, luminance: 0 },
      blending: 60,
      balance: 0,
    },
  }),

  // --- Film & Vintage ---
  makePreset('builtin-film-matte', 'Matte Film', 'Film & Vintage', {
    temperature: 8,
    contrast: 12,
    highlights: -22,
    shadows: 22,
    saturation: -12,
    toneCurveMode: 'point',
    pointCurves: {
      rgb: [
        { x: 0, y: 0.09 },
        { x: 0.24, y: 0.24 },
        { x: 0.78, y: 0.8 },
        { x: 1, y: 0.94 },
      ],
      red: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
      green: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
      blue: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
    },
    effects: {
      vignetteAmount: -14,
      vignetteMidpoint: 50,
      vignetteRoundness: 0,
      vignetteFeather: 68,
      grainAmount: 24,
      grainSize: 32,
      grainRoughness: 55,
    },
  }),
  makePreset('builtin-film-vintage', 'Vintage Fade', 'Film & Vintage', {
    temperature: 14,
    tint: 6,
    contrast: -8,
    highlights: -28,
    shadows: 26,
    saturation: -22,
    toneCurveMode: 'point',
    pointCurves: {
      rgb: [
        { x: 0, y: 0.12 },
        { x: 0.5, y: 0.52 },
        { x: 1, y: 0.91 },
      ],
      red: [
        { x: 0, y: 0.03 },
        { x: 1, y: 0.98 },
      ],
      green: [
        { x: 0, y: 0.01 },
        { x: 1, y: 0.97 },
      ],
      blue: [
        { x: 0, y: 0.06 },
        { x: 1, y: 0.88 },
      ],
    },
    effects: {
      vignetteAmount: -22,
      vignetteMidpoint: 45,
      vignetteRoundness: 20,
      vignetteFeather: 75,
      grainAmount: 32,
      grainSize: 40,
      grainRoughness: 62,
    },
  }),
  makePreset('builtin-film-gold', 'Kodak Warm Gold', 'Film & Vintage', {
    temperature: 18,
    tint: 4,
    contrast: 16,
    highlights: -15,
    shadows: 14,
    vibrance: 16,
    colorGrading: {
      shadows: { hue: 40, saturation: 14, luminance: 0 },
      midtones: { hue: 36, saturation: 12, luminance: 2 },
      highlights: { hue: 48, saturation: 20, luminance: 4 },
      global: { hue: 0, saturation: 0, luminance: 0 },
      blending: 65,
      balance: 10,
    },
    effects: {
      vignetteAmount: -12,
      vignetteMidpoint: 55,
      vignetteRoundness: 0,
      vignetteFeather: 70,
      grainAmount: 20,
      grainSize: 28,
      grainRoughness: 48,
    },
  }),
  makePreset('builtin-film-fuji', 'Fuji Cool Green', 'Film & Vintage', {
    temperature: -6,
    tint: -10,
    contrast: 14,
    highlights: -18,
    shadows: 18,
    vibrance: 12,
    hsl: {
      hue: { ...zeroHsl(), green: 14, aqua: -10, blue: -8 },
      saturation: { ...zeroHsl(), green: 14, yellow: -12 },
      luminance: { ...zeroHsl(), green: -6 },
    },
    colorGrading: {
      shadows: { hue: 162, saturation: 20, luminance: -2 },
      midtones: { hue: 0, saturation: 0, luminance: 0 },
      highlights: { hue: 52, saturation: 10, luminance: 3 },
      global: { hue: 0, saturation: 0, luminance: 0 },
      blending: 60,
      balance: -5,
    },
    effects: {
      vignetteAmount: -10,
      vignetteMidpoint: 55,
      vignetteRoundness: 0,
      vignetteFeather: 70,
      grainAmount: 18,
      grainSize: 24,
      grainRoughness: 45,
    },
  }),

  // --- Portrait & Airy ---
  makePreset('builtin-airy-bright', 'Bright & Airy', 'Portrait & Airy', {
    exposure: 0.45,
    contrast: -12,
    highlights: -26,
    shadows: 38,
    whites: 18,
    blacks: 16,
    clarity: -8,
    vibrance: 10,
    saturation: -8,
    calibration: { profile: 'Portrait' },
  }),
  makePreset('builtin-portrait-soft', 'Soft Studio Portrait', 'Portrait & Airy', {
    temperature: 6,
    contrast: 8,
    highlights: -18,
    shadows: 24,
    texture: -12,
    clarity: -6,
    vibrance: 12,
    hsl: {
      hue: { ...zeroHsl(), orange: 4 },
      saturation: { ...zeroHsl(), red: -10, orange: -8 },
      luminance: { ...zeroHsl(), orange: 12 },
    },
    calibration: { profile: 'Portrait' },
  }),
  makePreset('builtin-golden-hour', 'Golden Hour Glow', 'Portrait & Airy', {
    temperature: 24,
    tint: 6,
    exposure: 0.15,
    contrast: 12,
    highlights: -22,
    shadows: 24,
    clarity: -6,
    dehaze: -10,
    vibrance: 18,
    colorGrading: {
      shadows: { hue: 28, saturation: 14, luminance: 2 },
      midtones: { hue: 38, saturation: 16, luminance: 3 },
      highlights: { hue: 46, saturation: 24, luminance: 4 },
      global: { hue: 0, saturation: 0, luminance: 0 },
      blending: 70,
      balance: 15,
    },
  }),
  makePreset('builtin-pastel-dream', 'Pastel Dream', 'Portrait & Airy', {
    exposure: 0.3,
    contrast: -16,
    highlights: -30,
    shadows: 32,
    blacks: 18,
    vibrance: 14,
    saturation: -16,
    colorGrading: {
      shadows: { hue: 230, saturation: 16, luminance: 6 },
      midtones: { hue: 330, saturation: 10, luminance: 2 },
      highlights: { hue: 42, saturation: 14, luminance: 4 },
      global: { hue: 0, saturation: 0, luminance: 0 },
      blending: 75,
      balance: 0,
    },
  }),

  // --- Landscape ---
  makePreset('builtin-land-crisp', 'Crisp Landscape', 'Landscape', {
    contrast: 20,
    highlights: -32,
    shadows: 28,
    whites: 16,
    blacks: -12,
    texture: 18,
    clarity: 24,
    dehaze: 18,
    vibrance: 24,
    detail: {
      sharpenAmount: 45,
      sharpenRadius: 1.1,
      sharpenDetail: 30,
      sharpenMasking: 35,
      noiseLuminance: 0,
      noiseColor: 10,
    },
    calibration: { profile: 'Landscape' },
  }),
  makePreset('builtin-land-dramatic', 'Dramatic Dehaze', 'Landscape', {
    contrast: 32,
    highlights: -48,
    shadows: 22,
    whites: 20,
    blacks: -20,
    clarity: 38,
    dehaze: 42,
    vibrance: 20,
    saturation: -6,
    effects: {
      vignetteAmount: -24,
      vignetteMidpoint: 45,
      vignetteRoundness: -10,
      vignetteFeather: 65,
      grainAmount: 0,
      grainSize: 25,
      grainRoughness: 50,
    },
    calibration: { profile: 'Vivid' },
  }),
];

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function scaleHslChannel(
  ch: EditSettings['hsl']['hue'],
  factor: number
): EditSettings['hsl']['hue'] {
  return {
    red: clamp(Math.round(ch.red * factor), -100, 100),
    orange: clamp(Math.round(ch.orange * factor), -100, 100),
    yellow: clamp(Math.round(ch.yellow * factor), -100, 100),
    green: clamp(Math.round(ch.green * factor), -100, 100),
    aqua: clamp(Math.round(ch.aqua * factor), -100, 100),
    blue: clamp(Math.round(ch.blue * factor), -100, 100),
    purple: clamp(Math.round(ch.purple * factor), -100, 100),
    magenta: clamp(Math.round(ch.magenta * factor), -100, 100),
  };
}

/**
 * Applies a Preset on top of a photo's existing EditSettings without wiping
 * framing (crop / transform / spots / masks) unless the preset explicitly sets them.
 * Supports Lightroom-style Preset Intensity [0..200%] (default 100%).
 */
export function applyPresetToSettings(
  current: EditSettings,
  presetSettings: Partial<EditSettings>,
  intensityPercent = 100
): EditSettings {
  const base = createDefaultEditSettings();
  // Preserve current photo's geometry & local tools by default
  base.crop = JSON.parse(JSON.stringify(current.crop));
  base.transform = JSON.parse(JSON.stringify(current.transform));
  base.spots = JSON.parse(JSON.stringify(current.spots));
  base.masks = JSON.parse(JSON.stringify(current.masks));

  const patch: Partial<EditSettings> = JSON.parse(JSON.stringify(presetSettings));
  const merged: EditSettings = {
    ...base,
    ...patch,
    parametricCurve: {
      ...base.parametricCurve,
      ...(patch.parametricCurve ?? {}),
    },
    pointCurves: {
      ...base.pointCurves,
      ...(patch.pointCurves ?? {}),
    },
    hsl: {
      hue: { ...base.hsl.hue, ...(patch.hsl?.hue ?? {}) },
      saturation: { ...base.hsl.saturation, ...(patch.hsl?.saturation ?? {}) },
      luminance: { ...base.hsl.luminance, ...(patch.hsl?.luminance ?? {}) },
    },
    colorGrading: {
      ...base.colorGrading,
      ...(patch.colorGrading ?? {}),
    },
    detail: {
      ...base.detail,
      ...(patch.detail ?? {}),
    },
    effects: {
      ...base.effects,
      ...(patch.effects ?? {}),
    },
    calibration: {
      ...base.calibration,
      ...(patch.calibration ?? {}),
    },
  };

  if (Math.abs(intensityPercent - 100) < 0.01) {
    return merged;
  }

  const f = clamp(intensityPercent, 0, 200) / 100;
  merged.temperature = clamp(Math.round(merged.temperature * f), -100, 100);
  merged.tint = clamp(Math.round(merged.tint * f), -100, 100);
  merged.exposure = clamp(Number((merged.exposure * f).toFixed(2)), -5, 5);
  merged.contrast = clamp(Math.round(merged.contrast * f), -100, 100);
  merged.highlights = clamp(Math.round(merged.highlights * f), -100, 100);
  merged.shadows = clamp(Math.round(merged.shadows * f), -100, 100);
  merged.whites = clamp(Math.round(merged.whites * f), -100, 100);
  merged.blacks = clamp(Math.round(merged.blacks * f), -100, 100);
  merged.texture = clamp(Math.round(merged.texture * f), -100, 100);
  merged.clarity = clamp(Math.round(merged.clarity * f), -100, 100);
  merged.dehaze = clamp(Math.round(merged.dehaze * f), -100, 100);
  merged.vibrance = clamp(Math.round(merged.vibrance * f), -100, 100);
  merged.saturation = clamp(Math.round(merged.saturation * f), -100, 100);

  merged.parametricCurve = {
    highlights: clamp(Math.round(merged.parametricCurve.highlights * f), -100, 100),
    lights: clamp(Math.round(merged.parametricCurve.lights * f), -100, 100),
    darks: clamp(Math.round(merged.parametricCurve.darks * f), -100, 100),
    shadows: clamp(Math.round(merged.parametricCurve.shadows * f), -100, 100),
  };

  // Scale point curves toward identity y = x
  const scaleCurve = (pts: Array<{ x: number; y: number }>) =>
    pts.map((pt) => ({
      x: pt.x,
      y: clamp(pt.x + (pt.y - pt.x) * f, 0, 1),
    }));
  merged.pointCurves = {
    rgb: scaleCurve(merged.pointCurves.rgb),
    red: scaleCurve(merged.pointCurves.red),
    green: scaleCurve(merged.pointCurves.green),
    blue: scaleCurve(merged.pointCurves.blue),
  };

  merged.hsl = {
    hue: scaleHslChannel(merged.hsl.hue, f),
    saturation: scaleHslChannel(merged.hsl.saturation, f),
    luminance: scaleHslChannel(merged.hsl.luminance, f),
  };

  const scaleWheel = (w: EditSettings['colorGrading']['shadows']) => ({
    hue: w.hue,
    saturation: clamp(Math.round(w.saturation * f), 0, 100),
    luminance: clamp(Math.round(w.luminance * f), -100, 100),
  });
  merged.colorGrading = {
    ...merged.colorGrading,
    shadows: scaleWheel(merged.colorGrading.shadows),
    midtones: scaleWheel(merged.colorGrading.midtones),
    highlights: scaleWheel(merged.colorGrading.highlights),
    global: scaleWheel(merged.colorGrading.global),
  };

  merged.effects = {
    ...merged.effects,
    vignetteAmount: clamp(Math.round(merged.effects.vignetteAmount * f), -100, 100),
    grainAmount: clamp(Math.round(merged.effects.grainAmount * f), 0, 100),
    halationAmount: clamp(Math.round((merged.effects.halationAmount ?? 0) * f), 0, 100),
    bloomAmount: clamp(Math.round((merged.effects.bloomAmount ?? 0) * f), 0, 100),
  };

  return merged;
}

/**
 * Merges ONLY the user-selected edit groups from `source` into `target`.
 * Powers both Copy/Paste Settings (Ctrl+Shift+C / Ctrl+Shift+V) and Sync Selected Photos.
 */
export function mergeSelectedEditGroups(
  target: EditSettings,
  source: EditSettings,
  groups: EditGroupKey[]
): EditSettings {
  const next: EditSettings = JSON.parse(JSON.stringify(target));
  const src: EditSettings = JSON.parse(JSON.stringify(source));
  const groupSet = new Set(groups);

  if (groupSet.has('whiteBalance')) {
    next.temperature = src.temperature;
    next.tint = src.tint;
  }
  if (groupSet.has('tone')) {
    next.exposure = src.exposure;
    next.contrast = src.contrast;
    next.highlights = src.highlights;
    next.shadows = src.shadows;
    next.whites = src.whites;
    next.blacks = src.blacks;
  }
  if (groupSet.has('presence')) {
    next.texture = src.texture;
    next.clarity = src.clarity;
    next.dehaze = src.dehaze;
    next.vibrance = src.vibrance;
    next.saturation = src.saturation;
  }
  if (groupSet.has('toneCurve')) {
    next.toneCurveMode = src.toneCurveMode;
    next.parametricCurve = src.parametricCurve;
    next.pointCurves = src.pointCurves;
  }
  if (groupSet.has('hsl')) {
    next.hsl = src.hsl;
  }
  if (groupSet.has('colorGrading')) {
    next.colorGrading = src.colorGrading;
  }
  if (groupSet.has('detail')) {
    next.detail = src.detail;
  }
  if (groupSet.has('crop')) {
    next.crop = src.crop;
  }
  if (groupSet.has('transform')) {
    next.transform = src.transform;
  }
  if (groupSet.has('effects')) {
    next.effects = src.effects;
  }
  if (groupSet.has('calibration')) {
    next.calibration = src.calibration;
  }
  if (groupSet.has('masks')) {
    next.masks = src.masks.map((m) => cloneMask(m, m.name));
  }

  return next;
}

/**
 * Histogram-driven Auto-Tone algorithm (Lightroom "Auto" button).
 * Computes cumulative luminance percentiles P2, P15, P50 (median), P85, P98
 * to automatically balance midtone exposure, recover highlight/shadow clipping,
 * and expand flat dynamic range.
 */
export function computeAutoSettings(
  histogram: HistogramData,
  current: EditSettings
): Partial<EditSettings> {
  const bins = histogram.luma;
  let total = 0;
  for (let i = 0; i < 256; i += 1) total += bins[i];
  if (total === 0) return {};

  const percentile = (p: number): number => {
    const threshold = total * p;
    let acc = 0;
    for (let i = 0; i < 256; i += 1) {
      acc += bins[i];
      if (acc >= threshold) return i / 255;
    }
    return 1;
  };

  const p02 = percentile(0.02);
  const p15 = percentile(0.15);
  const p50 = percentile(0.5);
  const p85 = percentile(0.85);
  const p98 = percentile(0.98);

  // 1. Target median perceptual luminance around ~0.46 (classic middle grey in sRGB)
  const targetMedian = 0.46;
  const rawExposureDelta = (targetMedian - p50) * 2.2;
  const exposure =
    Math.round(
      Math.max(-2.5, Math.min(2.5, current.exposure + rawExposureDelta)) * 20
    ) / 20;

  // 2. Dynamic range spread: if [p02..p98] is narrow (hazy/flat), boost contrast & whites/blacks
  const spread = p98 - p02;
  const contrastDelta = spread < 0.72 ? Math.round((0.78 - spread) * 75) : 0;
  const contrast = Math.max(-40, Math.min(50, current.contrast + contrastDelta));

  // 3. Highlight & Shadow protection
  const highlights =
    p98 > 0.96 || histogram.highlightClipPercent > 1.5
      ? Math.max(-80, Math.min(0, current.highlights - 32))
      : p85 < 0.68
        ? Math.min(35, current.highlights + 15)
        : current.highlights;

  const shadows =
    p02 < 0.06 || p15 < 0.14 || histogram.shadowClipPercent > 2.0
      ? Math.min(75, Math.max(0, current.shadows + 32))
      : p15 > 0.32
        ? Math.max(-35, current.shadows - 15)
        : current.shadows;

  // 4. Endpoint snapping (Whites & Blacks)
  const whites =
    p98 < 0.88
      ? Math.min(45, current.whites + Math.round((0.92 - p98) * 140))
      : current.whites;
  const blacks =
    p02 > 0.1
      ? Math.max(-45, current.blacks - Math.round((p02 - 0.04) * 160))
      : current.blacks;

  // 5. Gentle vibrance lift if untouched
  const vibrance = current.vibrance === 0 ? 12 : current.vibrance;

  return {
    exposure,
    contrast,
    highlights,
    shadows,
    whites,
    blacks,
    vibrance,
  };
}
