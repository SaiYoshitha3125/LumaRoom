import { describe, it, expect } from 'vitest';
import {
  CAMERA_PROFILES,
  fitCropToAspectRatio,
  solveGuidedUpright,
} from '@/lib/geometryMath';
import type { CropSettings } from '@/types/models';

describe('fitCropToAspectRatio', () => {
  const fullCrop: CropSettings = {
    x: 0,
    y: 0,
    width: 1,
    height: 1,
    angle: 0,
    aspectRatio: 'original',
  };

  it('fits a 1:1 square inside a 3:2 landscape image (6000x4000)', () => {
    const fitted = fitCropToAspectRatio(fullCrop, '1:1', 6000, 4000);
    const cropPixelW = fitted.width * 6000;
    const cropPixelH = fitted.height * 4000;

    expect(cropPixelW / cropPixelH).toBeCloseTo(1.0, 4);
    expect(fitted.x).toBeGreaterThanOrEqual(0);
    expect(fitted.y).toBeGreaterThanOrEqual(0);
    expect(fitted.x + fitted.width).toBeLessThanOrEqual(1 + 1e-6);
    expect(fitted.y + fitted.height).toBeLessThanOrEqual(1 + 1e-6);
  });

  it('fits a 16:9 widescreen crop inside a 3:2 image cleanly', () => {
    const fitted = fitCropToAspectRatio(fullCrop, '16:9', 6000, 4000);
    const cropPixelW = fitted.width * 6000;
    const cropPixelH = fitted.height * 4000;
    expect(cropPixelW / cropPixelH).toBeCloseTo(16 / 9, 4);
    expect(fitted.width).toBeCloseTo(1.0, 4);
  });
});

describe('solveGuidedUpright', () => {
  it('computes horizon straightening angle from a single tilted horizontal guide', () => {
    // Tilted slightly downward to the right across a square frame
    const res = solveGuidedUpright(
      [{ x1: 0.1, y1: 0.45, x2: 0.9, y2: 0.55 }],
      1000,
      1000
    );
    expect(res.rotate).toBeLessThan(0);
    expect(Math.abs(res.rotate)).toBeGreaterThan(5);
  });

  it('computes vertical keystone correction from two converging building walls', () => {
    // Left wall leans inward toward top-right; right wall leans inward toward top-left
    const res = solveGuidedUpright(
      [
        { x1: 0.25, y1: 0.15, x2: 0.20, y2: 0.85 },
        { x1: 0.75, y1: 0.15, x2: 0.80, y2: 0.85 },
      ],
      1000,
      1000
    );
    expect(res.rotate).toBeCloseTo(0, 1);
    expect(Math.abs(res.vertical)).toBeGreaterThan(5);
  });
});

describe('Camera Calibration Profiles', () => {
  it('preserves neutral greys (each column/row of the 3x3 matrix maps (1,1,1) to (1,1,1))', () => {
    for (const [, spec] of Object.entries(CAMERA_PROFILES)) {
      const m = spec.matrix;
      // Matrix is column-major: row r has entries m[r], m[3+r], m[6+r]
      for (let r = 0; r < 3; r += 1) {
        const out = m[r] + m[3 + r] + m[6 + r];
        expect(out).toBeCloseTo(1.0, 4);
      }
    }
  });
});
