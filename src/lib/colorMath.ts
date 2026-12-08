import { createDefaultEditSettings, type EditSettings } from '@/types/models';

/**
 * Exact IEC 61966-2-1 sRGB EOTF (Electro-Optical Transfer Function):
 * converts display-encoded sRGB [0, 1] into linear physical light [0, 1].
 */
export function srgbToLinear(c: number): number {
  const clamped = Math.max(0, Math.min(1, c));
  if (clamped <= 0.04045) {
    return clamped / 12.92;
  }
  return Math.pow((clamped + 0.055) / 1.055, 2.4);
}

/**
 * Exact IEC 61966-2-1 sRGB OETF (Opto-Electronic Transfer Function):
 * converts linear light [0, 1] back into gamma-encoded sRGB [0, 1] for display.
 */
export function linearToSrgb(c: number): number {
  const clamped = Math.max(0, Math.min(1, c));
  if (clamped <= 0.0031308) {
    return clamped * 12.92;
  }
  return 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
}

/**
 * Converts relative Temperature [-100, 100] (Blue <-> Amber) and
 * Tint [-100, 100] (Green <-> Magenta) sliders into linear-light RGB channel multipliers.
 *
 * The multipliers are normalized against Rec.709 luminance (0.2126 R + 0.7152 G + 0.0722 B)
 * so shifting White Balance does NOT accidentally brighten or darken the photograph.
 */
export function whiteBalanceMultipliers(
  temperature: number,
  tint: number
): [number, number, number] {
  const t = Math.max(-100, Math.min(100, temperature)) / 100;
  const g = Math.max(-100, Math.min(100, tint)) / 100;

  // Exponential gain mapping ensures symmetric perceptual shifts:
  // +temp warms (boosts R, attenuates B); +tint adds magenta (attenuates G).
  const rawR = Math.pow(2, t * 0.45 + g * 0.15);
  const rawG = Math.pow(2, -g * 0.35);
  const rawB = Math.pow(2, -t * 0.45 + g * 0.15);

  const luma = 0.2126 * rawR + 0.7152 * rawG + 0.0722 * rawB;
  const invLuma = luma > 1e-6 ? 1 / luma : 1;

  return [rawR * invLuma, rawG * invLuma, rawB * invLuma];
}

/**
 * Inverse White Balance solver for the Eyedropper tool.
 * Given a sampled linear RGB pixel (r, g, b) that should become neutral grey (R' = G' = B'),
 * solves analytically for the (temperature, tint) slider values whose multipliers neutralize it.
 *
 * Math derivation:
 *   We want rawR * r == rawB * b  =>  2^(0.9 * t) = b / r  =>  t = log2(b / r) / 0.9
 *   And rawG * g == sqrt(rawR * rawB) * sqrt(r * b)
 *     since rawR * rawB = 2^(0.3 * g_tint), sqrt(rawR * rawB) = 2^(0.15 * g_tint)
 *     so 2^(-0.5 * g_tint) = sqrt(r * b) / g  =>  g_tint = log2(g / sqrt(r * b)) / 0.5
 */
export function estimateWhiteBalanceFromLinearRgb(
  r: number,
  g: number,
  b: number
): { temperature: number; tint: number } {
  const safeR = Math.max(1e-4, r);
  const safeG = Math.max(1e-4, g);
  const safeB = Math.max(1e-4, b);

  const tNorm = Math.log2(safeB / safeR) / 0.9;
  const tintNorm = Math.log2(safeG / Math.sqrt(safeR * safeB)) / 0.5;

  const temperature = Math.round(Math.max(-100, Math.min(100, tNorm * 100)));
  const tint = Math.round(Math.max(-100, Math.min(100, tintNorm * 100)));

  return { temperature, tint };
}

const DEFAULT_SETTINGS_JSON = JSON.stringify(createDefaultEditSettings());

export function hasNonDefaultEdits(settings: EditSettings): boolean {
  return JSON.stringify(settings) !== DEFAULT_SETTINGS_JSON;
}
