import type { CameraProfile, CropSettings, TransformSettings } from '@/types/models';

export interface AspectRatioPreset {
  id: string;
  label: string;
  ratio: number | null; // null = free or original
}

export const ASPECT_RATIO_PRESETS: AspectRatioPreset[] = [
  { id: 'original', label: 'Original', ratio: null },
  { id: 'free', label: 'Free', ratio: null },
  { id: '1:1', label: '1 : 1', ratio: 1 },
  { id: '4:5', label: '4 : 5', ratio: 4 / 5 },
  { id: '5:7', label: '5 : 7', ratio: 5 / 7 },
  { id: '3:2', label: '3 : 2', ratio: 3 / 2 },
  { id: '16:9', label: '16 : 9', ratio: 16 / 9 },
];

export function resolveAspectRatio(
  presetId: string,
  imageWidth: number,
  imageHeight: number
): number | null {
  if (presetId === 'free') return null;
  if (presetId === 'original') {
    return imageHeight > 0 ? imageWidth / imageHeight : 1;
  }
  const found = ASPECT_RATIO_PRESETS.find((p) => p.id === presetId);
  return found?.ratio ?? null;
}

/**
 * Fits a crop rectangle cleanly inside [0, 1] x [0, 1] while matching a target
 * pixel aspect ratio (`targetPixelRatio = cropPixelW / cropPixelH`).
 */
export function fitCropToAspectRatio(
  current: CropSettings,
  presetId: string,
  imageWidth: number,
  imageHeight: number
): CropSettings {
  const targetPixelRatio = resolveAspectRatio(presetId, imageWidth, imageHeight);
  if (targetPixelRatio === null || imageWidth <= 0 || imageHeight <= 0) {
    return { ...current, aspectRatio: presetId };
  }

  const imageRatio = imageWidth / imageHeight;
  // In normalized coordinates, (cropW * imageW) / (cropH * imageH) = targetPixelRatio
  // => cropW / cropH = targetPixelRatio / imageRatio
  const normRatio = targetPixelRatio / imageRatio;

  const centerX = current.x + current.width / 2;
  const centerY = current.y + current.height / 2;

  let width = current.width;
  let height = width / normRatio;

  if (height > 1) {
    height = 1;
    width = height * normRatio;
  }
  if (width > 1) {
    width = 1;
    height = width / normRatio;
  }

  const x = Math.max(0, Math.min(1 - width, centerX - width / 2));
  const y = Math.max(0, Math.min(1 - height, centerY - height / 2));

  return {
    ...current,
    x,
    y,
    width,
    height,
    aspectRatio: presetId,
  };
}

/**
 * Solves rotation and perspective keystone corrections from user-drawn
 * Guided Upright reference lines (coordinates in normalized [0, 1] image space).
 *
 * - Vertical guides (|dy| >= |dx|): average deviation from vertical sets `rotate`;
 *   difference in tilt between left and right vertical edges sets `vertical` keystone.
 * - Horizontal guides (|dx| > |dy|): average deviation from horizontal sets `rotate`;
 *   convergence between top and bottom horizontal edges sets `horizontal` keystone.
 */
export function solveGuidedUpright(
  lines: TransformSettings['guidedLines'],
  imageWidth: number,
  imageHeight: number
): { rotate: number; vertical: number; horizontal: number } {
  if (lines.length === 0 || imageWidth <= 0 || imageHeight <= 0) {
    return { rotate: 0, vertical: 0, horizontal: 0 };
  }

  const aspect = imageWidth / imageHeight;
  const verticalGuides: Array<{ midX: number; angleDeg: number }> = [];
  const horizontalGuides: Array<{ midY: number; angleDeg: number }> = [];

  for (const line of lines) {
    const dx = (line.x2 - line.x1) * aspect;
    const dy = line.y2 - line.y1;
    if (Math.hypot(dx, dy) < 1e-3) continue;

    if (Math.abs(dy) >= Math.abs(dx)) {
      // Orient downward (dy > 0) so angle sign is consistent
      const sdx = dy >= 0 ? dx : -dx;
      const sdy = Math.abs(dy);
      const angleDeg = (Math.atan2(sdx, sdy) * 180) / Math.PI;
      verticalGuides.push({ midX: (line.x1 + line.x2) * 0.5, angleDeg });
    } else {
      // Orient rightward (dx > 0)
      const sdx = Math.abs(dx);
      const sdy = dx >= 0 ? dy : -dy;
      const angleDeg = (Math.atan2(sdy, sdx) * 180) / Math.PI;
      horizontalGuides.push({ midY: (line.y1 + line.y2) * 0.5, angleDeg });
    }
  }

  let rotate = 0;
  let vertical = 0;
  let horizontal = 0;

  if (verticalGuides.length >= 2) {
    verticalGuides.sort((a, b) => a.midX - b.midX);
    const left = verticalGuides[0];
    const right = verticalGuides[verticalGuides.length - 1];
    const avgTilt = (left.angleDeg + right.angleDeg) * 0.5;
    rotate = Math.max(-10, Math.min(10, avgTilt));

    // Converging lines (left tilts right +, right tilts left -) -> positive vertical keystone fix
    const convergenceDeg = left.angleDeg - right.angleDeg;
    const spanX = Math.max(0.15, right.midX - left.midX);
    vertical = Math.max(
      -100,
      Math.min(100, Math.round((convergenceDeg / spanX) * 4.5))
    );
  } else if (verticalGuides.length === 1) {
    rotate = Math.max(-10, Math.min(10, verticalGuides[0].angleDeg));
  }

  if (horizontalGuides.length >= 2) {
    horizontalGuides.sort((a, b) => a.midY - b.midY);
    const top = horizontalGuides[0];
    const bottom = horizontalGuides[horizontalGuides.length - 1];
    if (verticalGuides.length === 0) {
      const avgHoriz = -(top.angleDeg + bottom.angleDeg) * 0.5;
      rotate = Math.max(-10, Math.min(10, avgHoriz));
    }
    const convergenceDeg = top.angleDeg - bottom.angleDeg;
    const spanY = Math.max(0.15, bottom.midY - top.midY);
    horizontal = Math.max(
      -100,
      Math.min(100, Math.round((convergenceDeg / spanY) * 4.5))
    );
  } else if (horizontalGuides.length === 1 && verticalGuides.length === 0) {
    rotate = Math.max(-10, Math.min(10, -horizontalGuides[0].angleDeg));
  }

  return {
    rotate: Math.round(rotate * 10) / 10,
    vertical,
    horizontal,
  };
}

export interface CameraProfileSpec {
  // Column-major 3x3 linear RGB calibration matrix for WebGL uniformMatrix3fv
  matrix: Float32Array;
  contrastBoost: number;
  description: string;
}

/**
 * Camera calibration profiles applied in linear light right after decode.
 * Stored in WebGL column-major order so each ROW sum (m[r] + m[3+r] + m[6+r]) === 1.0,
 * guaranteeing that neutral greys (R = G = B) stay strictly neutral with zero tint shift!
 */
export const CAMERA_PROFILES: Record<CameraProfile, CameraProfileSpec> = {
  Neutral: {
    // Slightly reduced chroma matrix + flatter tone for maximum editing latitude
    matrix: new Float32Array([
      0.94, 0.03, 0.03,
      0.03, 0.94, 0.03,
      0.03, 0.03, 0.94,
    ]),
    contrastBoost: -0.08,
    description: 'Low-contrast flat base for maximum grading latitude',
  },
  Standard: {
    // Exact identity matrix
    matrix: new Float32Array([
      1.0, 0.0, 0.0,
      0.0, 1.0, 0.0,
      0.0, 0.0, 1.0,
    ]),
    contrastBoost: 0.0,
    description: 'Balanced default rendering',
  },
  Vivid: {
    // Richer primary separation (each row sums to 1.00) + subtle contrast punch
    matrix: new Float32Array([
      1.14, -0.06, -0.07,
      -0.07, 1.12, -0.07,
      -0.07, -0.06, 1.14,
    ]),
    contrastBoost: 0.14,
    description: 'Punchy saturation and higher micro-contrast',
  },
  Landscape: {
    // Emphasizes deep blues and crisp greens while keeping neutral greys untouched
    matrix: new Float32Array([
      1.04, -0.05, -0.04,
      -0.03, 1.12, -0.08,
      -0.01, -0.07, 1.12,
    ]),
    contrastBoost: 0.1,
    description: 'Enhanced greens and sky blues for outdoor photography',
  },
  Portrait: {
    // Smooths red-orange skin tones gently while preserving exact neutral greys
    matrix: new Float32Array([
      0.98, 0.02, 0.01,
      0.03, 0.99, 0.02,
      -0.01, -0.01, 0.97,
    ]),
    contrastBoost: -0.04,
    description: 'Gentle skin-tone roll-off and softer contrast',
  },
};
